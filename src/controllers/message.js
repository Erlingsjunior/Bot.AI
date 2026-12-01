import { LLMService } from "../services/llm.js";
import { Database } from "../services/database.js";
import { WhatsAppService } from "../services/whatsapp.js";
import { PromptBuilder } from "../config/prompt-builder.js";
import { getClientId } from "../config/client-mapper.js";
import { ResponseValidator } from "../services/response-validator.js";

export class MessageController {
    constructor() {
        this.llm = new LLMService();
        this.db = new Database();
        this.whatsapp = new WhatsAppService();

        // Cache de PromptBuilders por cliente (evita recarregar configs)
        this.promptBuilders = {};

        // Cliente atual sendo processado
        this.currentClientId = null;

        this.initialized = false;
    }

    /**
     * Inicializa o controller (uma vez)
     */
    async init() {
        if (this.initialized) return;

        console.log(`🚀 Inicializando MessageController (MULTI-TENANT)`);

        // Inicializar banco de dados
        await this.db.init();

        // Testar LLM
        const llmOk = await this.llm.testConnection();
        if (!llmOk) {
            throw new Error(
                "LM Studio não está respondendo. Certifique-se que está rodando!"
            );
        }

        this.initialized = true;
        console.log(
            "✅ MessageController pronto! Sistema multi-tenant ativo.\n"
        );
    }

    /**
     * Garante que o PromptBuilder do cliente está carregado
     * Usa cache para não recarregar configs
     */
    async ensureClientLoaded(clientId) {
        // Se já tem no cache E é o mesmo cliente, retorna
        if (
            this.promptBuilders[clientId] &&
            this.currentClientId === clientId
        ) {
            return this.promptBuilders[clientId];
        }

        // Se mudou de cliente, LIMPAR CACHE ANTERIOR
        if (this.currentClientId && this.currentClientId !== clientId) {
            console.log(
                `🔄 Mudando de cliente: ${this.currentClientId} → ${clientId}`
            );
            console.log(`🧹 Limpando cache do cliente anterior...`);

            // Limpar cache do cliente anterior
            delete this.promptBuilders[this.currentClientId];
        }

        console.log(`📦 Carregando configuração do cliente: ${clientId}`);

        // Criar novo PromptBuilder
        const builder = new PromptBuilder();
        const loaded = await builder.loadClient(clientId);

        if (!loaded) {
            console.warn(
                `⚠️  Cliente ${clientId} não encontrado, usando default`
            );
            await builder.loadClient("default");
        }

        // Salvar no cache
        this.promptBuilders[clientId] = builder;
        this.currentClientId = clientId;

        console.log(`✅ Configuração carregada: ${clientId}\n`);

        return builder;
    }

    /**
     * Processa uma mensagem recebida
     */
    async processMessage(phone, text) {
        try {
            console.log(`\n${"=".repeat(70)}`);
            console.log(`📨 Nova mensagem de ${phone}`);
            console.log(`💬 "${text}"`);
            console.log("=".repeat(70));

            // Garantir que está inicializado
            if (!this.initialized) {
                await this.init();
            }

            // MULTI-TENANT: Descobrir qual cliente pelo telefone
            const clientId = getClientId(phone);
            this.currentClientId = clientId;

            // Carregar config do cliente (usa cache se já carregou)
            let promptBuilder = await this.ensureClientLoaded(clientId);

            console.log(`🏢 Cliente ativo: ${clientId}`);

            // VERIFICAÇÃO DE TRIAL
            const clientConfig = promptBuilder.getConfig();
            
            // Se não for o bot de onboarding e tiver trial habilitado
            if (clientId !== "botai-onboarding" && clientConfig.trial?.enabled) {
                const isTrialActive = this.db.isTrialActive(clientId);
                
                if (!isTrialActive) {
                    console.log(`⛔ Trial expirado para cliente ${clientId}`);
                    
                    // Se o cliente não for pagante (ainda não implementado, assumindo que se trial expirou e não converteu, bloqueia)
                    // Futuramente verificar status de pagamento aqui
                    
                    const trialExpiredMessage = "⚠️ O período de teste deste bot expirou.\n\nPara continuar usando, entre em contato com o suporte para ativar sua assinatura.";
                    await this.whatsapp.send(phone, trialExpiredMessage);
                    return;
                }
            }

            // Buscar histórico da conversa
            let conversation = this.db.getConversation(phone);
            const isFirstMessage = conversation.length === 0;

            // Adicionar mensagem do usuário ao histórico
            conversation.push({
                role: "user",
                content: text,
            });

            console.log(`📚 Histórico: ${conversation.length} mensagens`);

            // Construir prompt completo do cliente correto
            const systemPrompt = promptBuilder.buildAgentPrompt();
            const messages = [
                { role: "system", content: systemPrompt },
                ...conversation,
            ];

            // Enviar para IA
            console.log("🤖 Enviando para IA...");
            const response = await this.llm.chat(messages);

            if (response.error) {
                console.error("❌ Erro na IA:", response.errorMessage);
                await this.whatsapp.send(phone, response.content);
                return;
            }

            let aiResponse = response.content;

            // VALIDAR E LIMPAR resposta
            promptBuilder = await this.ensureClientLoaded(clientId);
            const validator = new ResponseValidator(promptBuilder.getConfig());

            // Limpar contaminação
            aiResponse = validator.validate(aiResponse);

            // Se ainda inválida, rejeitar
            if (!validator.isValid(aiResponse)) {
                console.error("❌ Resposta contaminada detectada!");
                console.log("Original:", response.content);
                console.log("Após limpeza:", aiResponse);

                // Usar resposta genérica segura
                aiResponse =
                    "Desculpe, tive um problema. Pode reformular sua pergunta?";
            }
            console.log(`✅ IA respondeu (${response.tokens} tokens)`);

            // Adicionar resposta da IA ao histórico
            conversation.push({
                role: "assistant",
                content: aiResponse,
            });

            // Salvar conversa atualizada
            await this.db.saveConversation(phone, conversation);

            // Verificar se é hora de extrair dados
            const shouldExtract = this.shouldExtractData(conversation);

            if (shouldExtract) {
                console.log("🔍 Tentando extrair dados do agendamento...");
                await this.tryExtractAndBook(
                    phone,
                    conversation,
                    promptBuilder
                );
            }

            // Enviar resposta para o usuário
            await this.whatsapp.send(phone, aiResponse);

            console.log("✅ Mensagem processada com sucesso!\n");
        } catch (error) {
            console.error("❌ Erro ao processar mensagem:", error);

            // Enviar mensagem de erro amigável
            await this.whatsapp.send(
                phone,
                "Desculpe, tive um problema técnico. Pode tentar novamente em alguns segundos?"
            );
        }
    }

    /**
     * Decide se deve tentar extrair dados
     */
    shouldExtractData(conversation) {
        // Extrair a cada 2 mensagens após a 3ª
        if (conversation.length < 3) return false;
        if (conversation.length % 2 !== 0) return false;

        return true;
    }

    /**
     * Tenta extrair dados e fazer agendamento
     */
    async tryExtractAndBook(phone, conversation, promptBuilder) {
        try {
            const clientId = getClientId(phone);

            // Construir prompt de extração
            const extractionPrompt = promptBuilder.buildExtractionPrompt();
            const messages = [
                { role: "system", content: extractionPrompt },
                ...conversation.slice(-6), // Últimas 6 mensagens
            ];

            // Extrair dados
            const extracted = await this.llm.extract(messages);

            if (!extracted) {
                console.log("⚠️  Não conseguiu extrair dados estruturados");
                return;
            }

            console.log(
                "📋 Dados extraídos:",
                JSON.stringify(extracted, null, 2)
            );

            // Verificar se está completo
            if (extracted.status !== "completo") {
                console.log(
                    "⏳ Dados ainda incompletos, aguardando mais informações"
                );
                return;
            }

            // Validar dados obrigatórios
            if (
                !extracted.nome ||
                !extracted.telefone ||
                !extracted.data ||
                !extracted.hora
            ) {
                console.log("⚠️  Faltam dados obrigatórios");
                return;
            }

            if (!extracted.servicos || extracted.servicos.length === 0) {
                console.log("⚠️  Nenhum serviço identificado");
                return;
            }

            // Verificar disponibilidade
            const available = this.db.checkAvailability(
                extracted.data,
                extracted.hora,
                clientId
            );

            if (!available) {
                console.log("❌ Horário indisponível!");

                // Buscar alternativas
                const suggestions = this.db.getSuggestedTimes(
                    extracted.data,
                    extracted.hora,
                    clientId
                );

                if (suggestions.length > 0) {
                    const suggestionsText = suggestions
                        .map(
                            (s, i) =>
                                `${i + 1}. ${this.formatDate(s.date)} às ${
                                    s.time
                                }`
                        )
                        .join("\n");

                    await this.whatsapp.send(
                        phone,
                        `Esse horário já está ocupado. 😊\n\nMas tenho essas opções disponíveis:\n${suggestionsText}\n\nQual prefere?`
                    );
                }

                return;
            }

            // Pegar config do cliente
            const config = promptBuilder.getConfig();

            // Salvar agendamento
            const appointment = {
                clientId: clientId,
                telefone: extracted.telefone,
                nome: extracted.nome,
                servicos: extracted.servicos,
                data: extracted.data,
                hora: extracted.hora,
                profissional: extracted.profissional || null,
            };

            const appointmentId = await this.db.saveAppointment(appointment);

            console.log(`✅ Agendamento criado: ${appointmentId}`);

            // Calcular valores
            const serviceDetails = this.getServiceDetails(
                extracted.servicos,
                config
            );
            const total = serviceDetails.reduce((sum, s) => sum + s.price, 0);
            const totalDuration = serviceDetails.reduce(
                (sum, s) => sum + s.duration,
                0
            );

            // Enviar confirmação
            const confirmationMessage = this.buildConfirmation(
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
            );

            await this.whatsapp.send(phone, confirmationMessage);

            console.log("🎉 Agendamento confirmado e notificado!");
        } catch (error) {
            console.error("❌ Erro ao extrair/agendar:", error);
        }
    }

    /**
     * Busca detalhes dos serviços
     */
    getServiceDetails(serviceIds, config) {
        return serviceIds
            .map((id) => {
                const service = config.services.find(
                    (s) => s.id === id || s.name === id
                );
                if (!service) {
                    console.warn(`⚠️  Serviço não encontrado: ${id}`);
                    return null;
                }
                return service;
            })
            .filter(Boolean);
    }

    /**
     * Constrói mensagem de confirmação
     */
    buildConfirmation(data, config) {
        const servicesText = data.servicos
            .map(
                (s) =>
                    `   • ${s.name} - R$ ${s.price.toFixed(2)} (${
                        s.duration
                    }min)`
            )
            .join("\n");

        const dateFormatted = this.formatDate(data.data);

        let message = `✅ AGENDAMENTO CONFIRMADO!\n\n`;
        message += `👤 Nome: ${data.nome}\n`;
        message += `📱 Contato: ${data.telefone}\n`;
        message += `💇 Serviços:\n${servicesText}\n`;
        message += `📅 Data: ${dateFormatted}\n`;
        message += `⏰ Horário: ${data.hora}\n`;
        message += `⏱️  Duração total: ${data.totalDuration} minutos\n`;
        message += `💰 Total: R$ ${data.total.toFixed(2)}\n\n`;

        if (data.profissional) {
            message += `👨‍💼 Profissional: ${data.profissional}\n\n`;
        }

        message += `📍 ${config.business.address}\n\n`;
        message += `Você receberá um lembrete 24h antes!\n`;
        message += `Qualquer dúvida, estou aqui! 😊`;

        return message;
    }

    /**
     * Formata data para pt-BR
     */
    formatDate(dateStr) {
        const date = new Date(dateStr + "T00:00:00");
        const days = [
            "Domingo",
            "Segunda",
            "Terça",
            "Quarta",
            "Quinta",
            "Sexta",
            "Sábado",
        ];
        const months = [
            "janeiro",
            "fevereiro",
            "março",
            "abril",
            "maio",
            "junho",
            "julho",
            "agosto",
            "setembro",
            "outubro",
            "novembro",
            "dezembro",
        ];

        const dayName = days[date.getDay()];
        const day = date.getDate();
        const month = months[date.getMonth()];

        return `${dayName}, ${day} de ${month}`;
    }

    /**
     * Reseta uma conversa
     */
    async resetConversation(phone) {
        await this.db.clearConversation(phone);
        console.log(`🔄 Conversa de ${phone} resetada`);
    }

    /**
     * Retorna estatísticas
     */
    getStats() {
        return this.db.getStats();
    }
}
