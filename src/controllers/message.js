import { LLMService } from "../services/llm.js";
import { getDatabase } from "../services/database.js";
import { WhatsAppService } from "../services/whatsapp.js";
import { PromptBuilder } from "../config/prompt-builder.js";
import { getClientId } from "../config/client-mapper.js";
import { ResponseValidator } from "../services/response-validator.js";
import { AbuseGuard } from "../services/abuse-guard.js";
import { LIMITS } from "../config/plans.js";
import { HandoffService, isHumanRequest } from "../services/handoff.js";
import { semanticIndex } from "../services/semantic.js";
import { avisaAgendamento, telefoneDeAvisos } from "../services/avisos.js";
import { semMarcas } from "../services/decision.js";
import { horasDaData } from "../config/horario.js";

const SAFE_FALLBACK =
    "Desculpe, não tenho essa informação no momento. Posso ajudar com nossos serviços ou com um agendamento?";

export class MessageController {
    constructor({
        db = getDatabase(),
        llm = new LLMService(),
        whatsapp = new WhatsAppService(),
        // Busca por significado; SEMANTIC_SEARCH=off volta para a busca por palavras
        semantic = process.env.SEMANTIC_SEARCH === "off" ? null : semanticIndex,
    } = {}) {
        this.llm = llm;
        this.semantic = semantic;
        this.db = db;
        this.whatsapp = whatsapp;
        this.guard = new AbuseGuard(db);
        this.handoff = new HandoffService({ db, whatsapp, llm });

        // Cache de PromptBuilders por cliente. Cada cliente tem o SEU builder;
        // nada é compartilhado entre clientes (evita contaminação e corrida).
        this.promptBuilders = {};

        this.initialized = false;
    }

    /**
     * Inicializa o controller (uma vez)
     */
    async init() {
        if (this.initialized) return;

        console.log(`🚀 Inicializando MessageController (MULTI-TENANT)`);

        await this.db.init();

        const llmOk = await this.llm.testConnection();
        if (!llmOk) {
            throw new Error(
                "LM Studio não está respondendo. Certifique-se que está rodando!"
            );
        }

        this.initialized = true;
        console.log("✅ MessageController pronto! Sistema multi-tenant ativo.\n");
    }

    /**
     * Garante que o PromptBuilder do cliente está carregado (com cache)
     */
    async ensureClientLoaded(clientId) {
        if (this.promptBuilders[clientId]) {
            return this.promptBuilders[clientId];
        }

        console.log(`📦 Carregando configuração do cliente: ${clientId}`);

        const builder = new PromptBuilder();
        const loaded = await builder.loadClient(clientId);

        if (!loaded) {
            console.warn(`⚠️  Cliente ${clientId} não encontrado, usando default`);
            await builder.loadClient("default");
        }

        this.promptBuilders[clientId] = builder;
        if (this.semantic) builder.warmSemantic(this.semantic); // segundo plano, não espera
        return builder;
    }

    /**
     * Força recarregar a config de um cliente (ex.: depois de editar o JSON)
     */
    reloadClient(clientId) {
        delete this.promptBuilders[clientId];
    }

    /**
     * Processa uma mensagem recebida
     * @param {string} phone - telefone de quem escreveu
     * @param {string} text - mensagem
     * @param {string} [clientId] - negócio que deve responder (padrão: descoberto pelo telefone)
     */
    /**
     * @param {{ send?: (phone, message) => Promise<any> }} [channel]
     *   Para onde vai a resposta. Padrão: WhatsApp. O chat web passa um coletor.
     */
    async processMessage(phone, text, clientId = getClientId(phone), channel = {}) {
        // WhatsApp não desenha opção dentro da frase: vai o texto limpo, sem [[ ]]
        const send = channel.send || ((p, m) => this.whatsapp.send(p, semMarcas(m)));
        try {
            console.log(`\n${"=".repeat(70)}`);
            console.log(`📨 Nova mensagem de ${phone} para ${clientId}`);
            console.log(`💬 "${text}"`);
            console.log("=".repeat(70));

            if (!this.initialized) {
                await this.init();
            }

            const promptBuilder = await this.ensureClientLoaded(clientId);
            const clientConfig = promptBuilder.getConfig();

            // VERIFICAÇÃO DE TRIAL
            if (clientId !== "botai-onboarding" && clientConfig.trial?.enabled) {
                if (!this.db.isTrialActive(clientId)) {
                    console.log(`⛔ Trial expirado para cliente ${clientId}`);
                    await send(
                        phone,
                        "⚠️ O período de teste deste bot expirou.\n\nPara continuar usando, entre em contato com o suporte para ativar sua assinatura."
                    );
                    return;
                }
            }

            // ATENDIMENTO HUMANO: se uma pessoa da equipe assumiu, o bot fica em silêncio
            if (this.handoff.isPaused(clientId, phone)) {
                console.log("🤫 Humano atendendo esta pessoa; bot em silêncio");
                return;
            }
            if (isHumanRequest(text)) {
                await this.handToHuman(clientId, phone, text, clientConfig, null, send);
                return;
            }

            // ANTI-ABUSO: filtro, strikes e cotas ANTES da IA (custo zero)
            const gate = await this.guard.precheck(clientId, phone, text, clientConfig);
            if (!gate.allowed) {
                console.log(`🛡️  Bloqueado antes da IA (${gate.reason})`);
                await send(phone, gate.reply);
                return; // não entra no histórico: mantém o contexto limpo
            }

            // Histórico DESTA pessoa com ESTE negócio
            const conversation = this.db.getConversation(clientId, phone);
            conversation.push({ role: "user", content: text });

            console.log(`📚 Histórico: ${conversation.length} mensagens`);

            // no chat do site a apresentação já está NA TELA antes do cliente escrever:
            // sem este aviso a IA se apresentava de novo ("Oi! Sou a Marina..." duas vezes)
            const jaApresentou = channel.saudacaoNaTela && !conversation.some((m) => m.role === "assistant");
            const reply = await this.generateValidatedReply(promptBuilder, conversation, {
                extra: jaApresentou
                    ? `\n\n# NESTA CONVERSA\nO cliente JÁ VIU na tela a sua apresentação: "${String(clientConfig.ai?.greeting || "").slice(0, 300)}". NÃO se apresente de novo e não repita essa frase. Responda direto ao que ele escreveu; se ele só cumprimentou, cumprimente de volta em poucas palavras e pergunte como pode ajudar, de um jeito diferente da apresentação.`
                    : "",
            });
            await this.guard.recordReply(clientId, phone, reply.usage);

            if (reply.error) {
                await send(phone, reply.text);
                return;
            }

            if (reply.human) {
                await this.handToHuman(clientId, phone, text, clientConfig, conversation, send);
                return;
            }

            if (reply.outOfScope) {
                console.log("🛡️  Pedido fora do escopo (strike)");
                await this.guard.addStrike(clientId, phone);
                await send(phone, reply.text);
                return; // fora do escopo também não entra no histórico
            }

            // ENCAMINHAMENTO decidido pela IA (ex.: quer criar um chatbot → Dave).
            // A IA escreve a frase; o código garante o link e o botão.
            if (reply.route) {
                const route = (clientConfig.routes || []).find((r) => r.id === reply.route);
                console.log(`↪️  Encaminhamento "${route.id}" (decidido pela IA)`);
                let message = reply.text || route.reply;
                if (route.link && !message.toLowerCase().includes(route.link.split("#")[0].toLowerCase())) {
                    message += `\n👉 ${route.link}`;
                }
                conversation.push({ role: "assistant", content: message });
                await this.db.saveConversation(clientId, phone, conversation.slice(-LIMITS.storedMessages));
                await send(phone, message, { action: route.action || null, sugestoes: reply.sugestoes, reacao: reply.reacao, expressao: reply.expressao || "explicando" });
                return;
            }

            let aiResponse = reply.text;
            conversation.push({ role: "assistant", content: aiResponse });

            // Tentar agendar. Se o sistema tiver algo a dizer (confirmação real
            // ou horário ocupado), essa mensagem SUBSTITUI a da IA, para o bot
            // nunca dizer "confirmado" quando o horário não foi reservado.
            if (this.shouldExtractData(conversation)) {
                console.log("🔍 Tentando extrair dados do agendamento...");
                const result = await this.tryExtractAndBook(
                    clientId,
                    conversation,
                    promptBuilder
                );
                if (result?.message) {
                    aiResponse = result.message;
                    conversation[conversation.length - 1].content = aiResponse;
                    // a mensagem mudou (confirmação real / horário ocupado): sugestões antigas não valem
                    reply.sugestoes = result.status === "booked" ? ["Obrigado!", "Quero saber mais"] : [];
                    // reserva feita = comemora; horário ocupado = explica as opções
                    reply.expressao = result.status === "booked" ? "feliz" : "explicando";
                    reply.expressoes = null;
                }
            }

            await this.db.saveConversation(
                clientId,
                phone,
                conversation.slice(-LIMITS.storedMessages)
            );
            await send(phone, aiResponse, { sugestoes: reply.sugestoes || [], reacao: reply.reacao || null, expressao: reply.expressao || null, expressoes: reply.expressoes || null });

            console.log("✅ Mensagem processada com sucesso!\n");
        } catch (error) {
            console.error("❌ Erro ao processar mensagem:", error);
            await send(
                phone,
                "Desculpe, tive um problema técnico. Pode tentar novamente em alguns segundos?"
            );
        }
    }

    /**
     * Passa a conversa para uma pessoa da equipe: card com resumo + dados,
     * aviso ao responsável e resposta educada ao cliente.
     */
    async handToHuman(clientId, phone, text, config, conversation = null, send = (p, m) => this.whatsapp.send(p, m)) {
        const history = conversation || [...this.db.getConversation(clientId, phone), { role: "user", content: text }];
        const lastBot = [...history].reverse().find((m) => m.role === "assistant");
        const appointments = this.db
            .getAppointments({ clientId })
            .filter((a) => String(a.telefone).replace(/\D/g, "").endsWith(String(phone).replace(/\D/g, "").slice(-8)));
        const name = appointments.slice(-1)[0]?.nome;

        await this.handoff.createCard({
            kind: "atendimento",
            clientId,
            businessName: config.business.name,
            notifyPhone: telefoneDeAvisos(clientId, config),
            contact: { phone, name },
            stage: lastBot ? `última resposta do bot: "${String(lastBot.content).slice(0, 120)}"` : "início da conversa",
            reason: `pediu atendimento humano: "${String(text).slice(0, 120)}"`,
            data: {
                agendamentos: appointments.map((a) => `${a.data} ${a.hora} · ${(a.servicos || []).join(", ")} · ${a.status}`),
            },
            history,
            pause: true,
        });

        await send(
            phone,
            `Claro! 😊 Já chamei alguém da equipe de ${config.business.name}. Em instantes uma pessoa continua seu atendimento por aqui.`
        );
    }

    /**
     * Gera a resposta da IA e valida contra a config do negócio.
     * Se a resposta for bloqueada, a IA tenta UMA vez de novo sabendo o erro;
     * se falhar de novo, vai a resposta segura. Nunca sai resposta inválida.
     */
    async generateValidatedReply(promptBuilder, conversation, { extra = "" } = {}) {
        const config = promptBuilder.getConfig();
        const validator = new ResponseValidator(config);
        // As 2 últimas falas do cliente: "e quanto custa?" ainda puxa o assunto anterior.
        const recentUser = conversation
            .filter((m) => m.role === "user")
            .slice(-2)
            .map((m) => m.content)
            .join(" ");
        const selected = this.semantic ? await promptBuilder.selectSemantic(recentUser, this.semantic) : undefined;
        const systemPrompt = promptBuilder.buildAgentPrompt(new Date(), { query: recentUser, selected }) + extra;
        // As falas anteriores do bot vão no mesmo formato JSON que a IA deve devolver:
        // o histórico ensina o formato em vez de contradizê-lo.
        const history = conversation.slice(-LIMITS.historyMessages).map((m) =>
            m.role === "assistant"
                ? { role: "assistant", content: JSON.stringify({ acao: "responder", destino: null, resposta: m.content }) }
                : m
        );
        const usage = { promptTokens: 0, completionTokens: 0 };

        let correction = "";
        for (let attempt = 1; attempt <= 2; attempt++) {
            const response = await this.llm.chat(
                [{ role: "system", content: systemPrompt + correction }, ...history],
                { maxTokens: LIMITS.maxReplyTokens }
            );
            usage.promptTokens += response.promptTokens || 0;
            usage.completionTokens += response.completionTokens || 0;

            if (response.error) {
                console.error("❌ Erro na IA:", response.errorMessage);
                return { text: response.content, error: true, usage };
            }

            const result = validator.check(response.content);
            if (result.human) return { human: true, usage };
            if (result.format !== "json") console.log(`ℹ️  IA respondeu fora do JSON (${result.format}); lido mesmo assim`);
            const warnings = result.problems.filter((p) => p.severity === "aviso");
            if (warnings.length) {
                console.log("⚠️  Avisos do validador:", warnings.map((p) => p.type).join(", "));
            }
            if (result.ok) {
                console.log(`✅ IA respondeu (tentativa ${attempt})`);
                return { text: result.text, outOfScope: result.outOfScope, route: result.route, sugestoes: result.sugestoes, reacao: result.reacao, expressao: result.expressao, expressoes: result.expressoes, usage };
            }

            console.warn(
                `🚫 Resposta bloqueada (tentativa ${attempt}):`,
                result.problems.filter((p) => p.severity === "bloqueio").map((p) => p.detail).join("; ")
            );
            console.log("   Original:", response.content);
            correction = `\n\n# CORREÇÃO OBRIGATÓRIA\n${ResponseValidator.correctionNote(result.problems)}`;
        }

        return { text: SAFE_FALLBACK, usage };
    }

    /**
     * Decide se deve tentar extrair dados
     */
    shouldExtractData(conversation) {
        if (conversation.length < 3) return false;
        if (conversation.length % 2 !== 0) return false;
        // Sem telefone do cliente não há agendamento para fechar: não gasta IA
        // extraindo (era ~40% das chamadas no teste de carga).
        return conversation
            .filter((m) => m.role === "user")
            .slice(-6)
            .some((m) => /(\d[\s().-]*){10,}/.test(m.content));
    }

    /**
     * Tenta extrair dados e fazer agendamento.
     * @returns {null | {status: "booked"|"unavailable"|"duplicate", message?: string}}
     */
    async tryExtractAndBook(clientId, conversation, promptBuilder) {
        try {
            const messages = [
                { role: "system", content: promptBuilder.buildExtractionPrompt() },
                ...conversation.slice(-6),
            ];

            const extracted = await this.llm.extract(messages);

            if (!extracted) {
                console.log("⚠️  Não conseguiu extrair dados estruturados");
                return null;
            }

            console.log("📋 Dados extraídos:", JSON.stringify(extracted, null, 2));

            if (extracted.status !== "completo") {
                console.log("⏳ Dados ainda incompletos, aguardando mais informações");
                return null;
            }

            if (!extracted.nome || !extracted.telefone || !extracted.data || !extracted.hora) {
                console.log("⚠️  Faltam dados obrigatórios");
                return null;
            }

            const config = promptBuilder.getConfig();

            // Só aceita serviços que EXISTEM na config (anti-alucinação)
            const serviceDetails = this.getServiceDetails(extracted.servicos || [], config);
            if (serviceDetails.length === 0) {
                console.log("⚠️  Nenhum serviço válido identificado");
                return null;
            }

            const totalDuration = serviceDetails.reduce(
                (sum, s) => sum + (s.duration || 0),
                0
            ) || 60;

            // Já agendado nesta conversa? Não duplica.
            const duplicate = this.db
                .getAppointments({ clientId, date: extracted.data, phone: extracted.telefone })
                .find((a) => a.hora === extracted.hora && a.status === "confirmado");
            if (duplicate) {
                console.log(`ℹ️  Agendamento já existe (${duplicate.id}), ignorando`);
                return { status: "duplicate" };
            }

            const available = await this.db.checkAvailability(
                extracted.data,
                extracted.hora,
                clientId,
                totalDuration
            );

            if (!available) {
                console.log("❌ Horário indisponível!");

                const suggestions = await this.db.getSuggestedTimes(
                    extracted.data,
                    extracted.hora,
                    clientId,
                    {
                        duration: totalDuration,
                        hours: horasDaData(config.schedule, extracted.data),
                        interval: config.schedule?.interval,
                    }
                );

                if (suggestions.length === 0) {
                    return {
                        status: "unavailable",
                        message: "Esse horário já está ocupado e não tenho outros livres nesse dia. 😊 Prefere outro dia?",
                    };
                }

                const suggestionsText = suggestions
                    .map((s, i) => `${i + 1}. ${this.formatDate(s.date)} às ${s.time}`)
                    .join("\n");

                return {
                    status: "unavailable",
                    message: `Esse horário já está ocupado. 😊\n\nMas tenho essas opções disponíveis:\n${suggestionsText}\n\nQual prefere?`,
                };
            }

            const appointmentId = await this.db.saveAppointment({
                clientId,
                telefone: extracted.telefone,
                nome: extracted.nome,
                servicos: serviceDetails.map((s) => s.id),
                data: extracted.data,
                hora: extracted.hora,
                duracao: totalDuration,
                profissional: extracted.profissional || null,
            });

            console.log(`✅ Agendamento criado: ${appointmentId}`);

            // o dono PRECISA saber: destaque no monitor + WhatsApp de avisos
            await avisaAgendamento({
                clientId,
                businessName: config.business?.name || clientId,
                agendamento: {
                    nome: extracted.nome,
                    telefone: extracted.telefone,
                    servicos: serviceDetails.map((s) => s.name).join(", "),
                    dataTexto: this.formatDate(extracted.data),
                    hora: extracted.hora,
                },
                notifyPhone: telefoneDeAvisos(clientId, config),
                whatsapp: this.whatsapp,
            });

            const total = serviceDetails.reduce((sum, s) => sum + (s.price || 0), 0);

            return {
                status: "booked",
                message: this.buildConfirmation(
                    {
                        nome: extracted.nome,
                        telefone: extracted.telefone,
                        servicos: serviceDetails,
                        data: extracted.data,
                        hora: extracted.hora,
                        total,
                        totalDuration,
                        profissional: extracted.profissional,
                    },
                    config
                ),
            };
        } catch (error) {
            console.error("❌ Erro ao extrair/agendar:", error);
            return null;
        }
    }

    /**
     * Busca detalhes dos serviços (por id ou nome, sem diferenciar maiúsculas)
     */
    getServiceDetails(serviceIds, config) {
        const norm = (s) => String(s).trim().toLowerCase();
        return serviceIds
            .map((id) => {
                const service = config.services.find(
                    (s) => norm(s.id) === norm(id) || norm(s.name) === norm(id)
                );
                if (!service) {
                    console.warn(`⚠️  Serviço não encontrado: ${id}`);
                }
                return service || null;
            })
            .filter(Boolean);
    }

    /**
     * Constrói mensagem de confirmação
     */
    buildConfirmation(data, config) {
        const servicesText = data.servicos
            .map((s) => `   • ${s.name}${Number(s.price) > 0 ? ` - R$ ${Number(s.price).toFixed(2)}` : ""} (${s.duration}min)`)
            .join("\n");

        let message = `✅ AGENDAMENTO CONFIRMADO!\n\n`;
        message += `👤 Nome: ${data.nome}\n`;
        message += `📱 Contato: ${data.telefone}\n`;
        message += `📋 Serviços:\n${servicesText}\n`;
        message += `📅 Data: ${this.formatDate(data.data)}\n`;
        message += `⏰ Horário: ${data.hora}\n`;
        message += `⏱️  Duração total: ${data.totalDuration} minutos\n`;
        message += data.total > 0 ? `💰 Total: R$ ${data.total.toFixed(2)}\n\n` : `\n`;

        if (data.profissional) {
            message += `👨‍💼 Profissional: ${data.profissional}\n\n`;
        }

        message += `📍 ${config.business.address}\n\n`;
        if (config.features?.reminder24h) {
            message += `Você receberá um lembrete 24h antes!\n`;
        }
        message += `Qualquer dúvida, estou aqui! 😊`;

        return message;
    }

    /**
     * Formata data para pt-BR
     */
    formatDate(dateStr) {
        const date = new Date(dateStr + "T00:00:00");
        const days = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
        const months = [
            "janeiro", "fevereiro", "março", "abril", "maio", "junho",
            "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
        ];
        return `${days[date.getDay()]}, ${date.getDate()} de ${months[date.getMonth()]}`;
    }

    /**
     * Reseta uma conversa
     */
    async resetConversation(phone, clientId = getClientId(phone)) {
        await this.db.clearConversation(clientId, phone);
        console.log(`🔄 Conversa de ${phone} com ${clientId} resetada`);
    }

    getStats() {
        return this.db.getStats();
    }
}
