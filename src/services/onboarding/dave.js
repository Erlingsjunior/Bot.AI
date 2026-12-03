import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import {
    emptySheet, mergeSheet, nextStep, progress, buildSummary, sheetToClientConfig, profileOf, onlyDigits,
    premiumSignals, planFor, guessBranch, fieldPlan, CAMPOS_DO_RESUMO,
} from "./sheet.js";
import { HandoffService, isHumanRequest } from "../handoff.js";
import { compactSheet } from "../../config/prompt-onboarding.js";
import { buildSpeechPrompt, buildDaveExtractionPrompt, buildSiteReadingPrompt } from "../../config/prompt-onboarding.js";
import { normalize } from "../branch-profiles.js";
import { limpaSugestoes, limpaReacao, semMarcas } from "../decision.js";
import { importCatalog, formatReport } from "../catalog.js";
import { runBotQa } from "../bot-qa.js";
import { PromptBuilder } from "../../config/prompt-builder.js";
import { ResponseValidator } from "../response-validator.js";
import { addClient } from "../../config/client-mapper.js";
import { firstPaymentBRL, getPlanLimits, LIMITS } from "../../config/plans.js";

/**
 * MOTOR DO DAVE — conduz o onboarding do começo ao bot ativo.
 *
 * Etapas da sessão:
 *   coletando → resumo → test-drive → ativo
 *
 * A cada mensagem: EXTRAÇÃO (IA entende) → FICHA (código junta e valida)
 * → PLANEJADOR (código decide a próxima pergunta) → FALA (IA escreve).
 */

const MAX_ITEMS_HINT = 500;

/** Sem estes o bot não existe: nunca são pulados */
const REQUIRED_STEPS = /^(empresa|whatsapp|ramo|bot_nome|itens|item:.*|produto:.*|horario|pagamentos|dono_nome|dono_email|horario-invertido|generico)$/;
const EXAMPLES = {
    horario: "terça a sábado, das 9h às 19h",
    itens: "corte R$ 50 (30 min), barba R$ 40 (20 min)",
    pagamentos: "PIX, cartão e dinheiro",
    dono_email: "seunome@gmail.com",
};

const APPROVAL =/\b(aprov\w*|gostei|perfeito|t[áa] (bom|[óo]timo|legal|show|certo)|est[áa] (bom|[óo]timo|legal|show|certo|perfeito)|pode (ativar|liberar|ligar|criar)|show|top|ok)\b/i;
/** Palavra solta → assunto do resumo (atalhos "A equipe", "Serviços e preços", "Horário") */
const ASSUNTOS = [
    [/equipe|atendente|funcion[áa]ri|profissiona|manicures?\b|barbeiros?\b/i, "profissionais"],
    [/servi[çc]o|pre[çc]o|valor/i, "itens"],
    [/hor[áa]rio|\bdias?\b|abre|fecha/i, "horario"],
    [/endere[çc]o|local\b|rua\b/i, "endereco"],
    [/pagamento|pix|cart[ãa]o/i, "pagamentos"],
    [/nome do (assistente|bot)/i, "bot_nome"],
    [/\btom\b|jeito de falar/i, "tom"],
];

/** Pedido de mudança que não diz o quê (resposta: perguntar o que mudar) */
const PEDIDO_VAGO =
    /^(eu\s+)?(n[ãa]o\s+gostei|(eu\s+)?(quero|queria|preciso|vou|posso|gostaria\s+de)\s+(mudar|alterar|trocar|corrigir|ajustar)(\s+(uma\s+coisa|umas\s+coisas|algo|alguma\s+coisa|umas?\s+coisinhas?))?|mudar\s+algo)[\s.!]*$/i;
const CHANGE = /\b(mas|s[óo] que|mud(a|ar|e)|troc(a|ar|e)|corrig|errad|alter(a|ar|e)|faltou|n[ãa]o gostei)\b/i;

/** O dono reclamando que já respondeu */
const ALREADY_SAID = /\bj[áa] (te )?(falei|respondi|disse|mandei|passei|informei)\b|\bde ?novo\b|\boutra vez\b/i;

export class DaveEngine {
    /**
     * @param {{ db, llm, clientsDir?, reasoning? }} deps
     *   reasoning: esforço de raciocínio do Dave (env DAVE_REASONING_EFFORT; padrão "none")
     */
    constructor({ db, llm, whatsapp, clientsDir, reasoning, adminPhone } = {}) {
        this.db = db;
        this.llm = llm;
        this.handoff = new HandoffService({ db, whatsapp, llm });
        this.adminPhone = adminPhone ?? process.env.ADMIN_PHONE ?? null;
        this.clientsDir = clientsDir || path.join(process.cwd(), "src", "config", "clients");
        this.reasoning = reasoning ?? process.env.DAVE_REASONING_EFFORT ?? "none";
    }

    sessions() {
        return (this.db.data.onboardings ||= {});
    }

    get(id) {
        const s = this.sessions()[id];
        if (!s) throw new Error(`Sessão de onboarding não encontrada: ${id}`);
        return s;
    }

    /** Público: o que o site mostra (sem dados internos) */
    view(session) {
        return {
            id: session.id,
            stage: session.stage,
            progress: progress(session.sheet, session.channel),
            profile: profileOf(session.sheet).id,
            catalogs: Object.entries(profileOf(session.sheet).catalogos || {}).map(([key, c]) => ({ key, titulo: c.titulo })),
            clientId: session.clientId || null,
            payment: session.payment || null,
            qa: session.qa ? { passed: session.qa.passed, total: session.qa.total } : null,
            // respostas prontas para o dono tocar em vez de digitar
            sugestoes: session.sugestoes || [],
            // reação (like) do Dave na última mensagem do dono, igual à Marina
            reacao: session.reacao || null,
        };
    }

    async save() {
        await this.db.save();
    }

    // ---------------------------------------------------------------- início

    /**
     * @param {{ channel: "site"|"whatsapp", site?: {empresa, dificuldades, whatsapp, dono_nome, dono_email}, id? }} opts
     */
    async start({ channel = "site", site = {}, id } = {}) {
        const session = {
            id: id || randomUUID(),
            channel,
            createdAt: new Date().toISOString(),
            stage: "coletando",
            sheet: emptySheet(site),
            history: [],
            step: null,
            testdrive: [],
        };
        this.sessions()[session.id] = session;
        await this.readSite(session);
        const reply = await this.advance(session, { isFirst: true });
        await this.save();
        return { session: this.view(session), reply };
    }

    // ---------------------------------------------------------------- mensagens

    async message(id, text) {
        const session = this.get(id);
        session.history.push({ role: "user", content: text });
        session.sugestoes = [];
        session.reacao = null;
        let reply;

        // Pediu para falar com uma pessoa: card para a equipe do BotAí, com educação
        if (isHumanRequest(text) && session.stage !== "ativo") {
            await this.card(session, "atendimento", `pediu atendimento humano: "${String(text).slice(0, 120)}"`);
            reply = `Claro! 😊 Já avisei nossa equipe e alguém vai te chamar em breve${session.sheet.dono_email ? ` (ou pelo e-mail ${session.sheet.dono_email})` : ""}. Se quiser, enquanto isso eu sigo montando seu assistente por aqui.`;
            session.history.push({ role: "assistant", content: reply });
            await this.save();
            return { session: this.view(session), reply };
        }

        if (session.stage === "coletando" || session.stage === "resumo") {
            // "Já falei!": procura a resposta em tudo que o dono já escreveu
            const reclamou = ALREADY_SAID.test(text) && session.stage === "coletando";
            const patch = reclamou ? await this.recover(session) : await this.extract(session, text);
            separaProdutos(patch, session.sheet);
            // "sim, é barbearia": o palpite confirmado vira dado da ficha
            const palpite = session.step?.palpite;
            if (palpite && patch.confirmou === true && !patch[palpite.campo]) patch[palpite.campo] = palpite.valor;
            this.applyResets(session); // limpa o campo com problema ANTES de juntar a correção
            session.sheet = mergeSheet(session.sheet, patch, session.step?.key);
            // o campo reaberto no resumo foi respondido: volta a valer o normal
            if (session.sheet.reabrir && describePatch(patch)) session.sheet.reabrir = null;
            // mexeu em algo depois de ver o resumo: o próximo resumo diz "atualizei", não "tenho tudo"
            if (session.stage === "resumo" && describePatch(patch)) session.revisando = true;
            if (reclamou) {
                const achou = Object.keys(patch).length > 0;
                reply = `${achou ? "Tem razão, desculpa! Achei aqui no que você já tinha me mandado ✅" : "Desculpa, você tem razão. Não consegui achar essa resposta no que você mandou 😕"}\n\n${await this.advance(session, {})}`;
                session.history.push({ role: "assistant", content: reply });
                await this.save();
                return { session: this.view(session), reply };
            }
            const premium = await this.checkPremium(session);
            if (premium) {
                reply = `${premium}\n\n${await this.advance(session, { understood: describePatch(patch) })}`;
                session.history.push({ role: "assistant", content: reply });
                await this.save();
                return { session: this.view(session), reply };
            }

            if (session.stage === "resumo" && patch.confirmou_resumo === true && nextStep(session.sheet, session.channel).type === "resumo") {
                reply = await this.build(session);
            } else if (session.stage === "resumo") {
                reply = await this.reviseSummary(session, patch);
            } else {
                session.stage = "coletando";
                reply = await this.advance(session, { understood: describePatch(patch) });
            }
        } else if (session.stage === "test-drive") {
            if (APPROVAL.test(text) && !CHANGE.test(text)) {
                reply = await this.activate(session);
            } else {
                // pedido de ajuste: o mesmo caminho do resumo (aplica a correção, reabre o
                // assunto ou pergunta o que mudar). Antes, "não gostei" repetia o resumo para sempre.
                const patch = await this.extract(session, text);
                separaProdutos(patch, session.sheet);
                session.sheet = mergeSheet(session.sheet, patch, null);
                session.stage = "resumo";
                reply = await this.reviseSummary(session, patch);
            }
        } else if (session.stage === "ativo") {
            reply = `Seu assistente ${session.sheet.bot_nome} já está ativo 🎉 Para mudanças, fale com o suporte do BotAí.`;
        }

        session.history.push({ role: "assistant", content: reply });
        await this.save();
        return { session: this.view(session), reply };
    }

    /** Planilha enviada pelo site */
    async catalog(id, catalogKey, csvText) {
        const session = this.get(id);
        const profile = profileOf(session.sheet);
        const catalog = profile.catalogos?.[catalogKey];
        if (!catalog) throw new Error(`Modelo "${catalogKey}" não existe para o ramo ${profile.id}`);

        const report = importCatalog(csvText, catalog);
        let reply = formatReport(report, catalog.titulo.toLowerCase());
        if (!report.ok && report.errors.some((e) => /o limite é/.test(e.msg))) {
            // catálogo maior que o automático: não recusa, oferece o Premium
            session.premiumOffered = false;
            session.extraSignals = [`planilha com mais de ${MAX_ITEMS_HINT} itens`];
            reply = (await this.checkPremium(session)) || reply;
        }
        if (report.ok) {
            const patch =
                report.destino === "services"
                    ? { servicos: report.items.map((i) => ({ nome: i.name, preco: i.price, duracao_min: i.duration, descricao: i.description })) }
                    : { produtos: report.items.map((i) => ({ nome: i.name, preco: i.price, descricao: i.description, categoria: i.category })) };
            session.sheet = mergeSheet(session.sheet, patch, null);
            if (report.destino === "products") session.sheet.vende_produtos = true;
            session.stage = "coletando";
            reply += "\n\n" + (await this.advance(session, { understood: `planilha com ${report.items.length} itens importada` }));
        }
        session.history.push({ role: "assistant", content: reply });
        await this.save();
        return { session: this.view(session), reply, report };
    }

    // ---------------------------------------------------------------- premium e atendimento humano

    /** Cria um card (atendimento humano ou lead premium) para a equipe do BotAí */
    async card(session, kind, reason) {
        return this.handoff.createCard({
            kind,
            clientId: `onboarding:${session.id}`,
            businessName: session.sheet.empresa || "Novo cadastro",
            notifyPhone: this.adminPhone,
            contact: { phone: session.sheet.aviso_telefone || session.sheet.whatsapp || "não informado", name: session.sheet.dono_nome },
            stage: `onboarding ${progress(session.sheet, session.channel).pct}% (etapa "${session.stage}", próxima pergunta: ${session.step?.key || "-"})`,
            reason,
            data: { ...compactSheet(session.sheet), plano_indicado: planFor(session.sheet).name },
            history: session.history,
            pause: false,
        });
    }

    /**
     * Negócio maior do que o automático entrega bem? O Dave NÃO recua:
     * explica o Premium, gera card de lead e segue montando a versão automática.
     */
    async checkPremium(session) {
        if (session.premiumOffered) return null;
        const ownerTexts = session.history.filter((m) => m.role === "user").map((m) => m.content);
        const reasons = [...premiumSignals(session.sheet, ownerTexts), ...(session.extraSignals || [])];
        if (!reasons.length) return null;
        session.premiumOffered = true;
        session.premium = { reasons, at: new Date().toISOString() };
        await this.card(session, "lead-premium", reasons.join("; "));
        return `Pelo porte da ${session.sheet.empresa || "sua empresa"} (${reasons.join(", ")}), o ideal é o nosso plano *Premium* 💎:
• um especialista do BotAí configura tudo com você;
• catálogo, FAQ e dados sem limite, inclusive informações complexas;
• integrações com seus sistemas e acompanhamento exclusivo.

Já passei seu contato para a equipe e alguém te chama em breve. Enquanto isso, sigo montando a versão automática para você já ir testando.`;
    }

    // ---------------------------------------------------------------- planejar e falar

    async advance(session, { isFirst = false, understood = "", atualizou = false, soPergunta = false } = {}) {
        let step = nextStep(session.sheet, session.channel);

        // TRAVA ANTI-LOOPING: mesma pergunta 3x sem avançar
        session.attempts ||= {};
        if (step.type !== "resumo") {
            session.attempts[step.key] = (session.attempts[step.key] || 0) + 1;
            if (session.attempts[step.key] >= 3) {
                if (!REQUIRED_STEPS.test(step.key)) {
                    console.warn(`↪️  Pulando "${step.key}" após 3 tentativas`);
                    session.sheet.skipped[step.key] = true;
                    // segurança: se o plano não aceitar o "pular", não entra em recursão infinita
                    if (nextStep(session.sheet, session.channel).key === step.key) {
                        console.error(`❌ "${step.key}" não pode ser pulado; indo para o resumo`);
                        session.stage = "resumo";
                        return `Perfeito, tenho tudo o que preciso! ✅

${buildSummary(session.sheet)}`;
                    }
                    return this.advance(session, { isFirst, understood, atualizou });
                }
                step = { ...step, goal: `${step.goal} Dê um EXEMPLO de resposta para facilitar (ex.: "${EXAMPLES[step.key] || "responda em uma frase curta"}").` };
            }
        }
        session.step = step;
        if (step.type === "resumo") {
            session.stage = "resumo";
            session.sugestoes = ["Está tudo certo!", "Quero mudar uma coisa"];
            atualizou ||= Boolean(session.revisando);
            session.revisando = false;
            return `${atualizou ? "Pronto, atualizei ✅" : "Perfeito, tenho tudo o que preciso! ✅"}\n\n${buildSummary(session.sheet)}`;
        }
        return this.speak(session, step, { isFirst, understood, soPergunta });
    }

    /**
     * Fala do Dave = confirmação + pergunta, as duas escritas pela IA.
     * O CÓDIGO escolhe o assunto (planejador) e CONFERE a pergunta: uma só, sobre
     * aquele assunto, sem preço inventado. Saiu disso, vale a pergunta pronta.
     * (Antes a IA improvisava perguntas fora do roteiro e bagunçava a ficha.)
     */
    async speak(session, step, { isFirst, understood, soPergunta = false }) {
        const question = step.fallback;
        const prompt = buildSpeechPrompt({ sheet: session.sheet, goal: step.goal, understood, isFirst, channel: session.channel, question });
        const r = await this.llm.chat(
            [{ role: "system", content: prompt }, ...session.history.slice(-8)],
            { maxTokens: 400, temperature: 0.4, reasoningEffort: this.reasoning }
        );
        const raw = String(r.content || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
        const data = r.error ? null : parseJson(raw);

        const pergunta = data && questionOk(data.pergunta, step) ? String(data.pergunta).trim() : question;
        // as sugestões da IA valem para a pergunta DELA; na pergunta pronta, só as do código
        session.sugestoes = pergunta !== question ? limpaSugestoes(data.sugestoes, pergunta) : [];
        if (!session.sugestoes.length && step.palpite) session.sugestoes = ["Sim, isso mesmo", "Não, é outro"];
        // perguntas de escolha (ex.: como marcar com a equipe) trazem os atalhos prontos
        if (!session.sugestoes.length && step.sugestoes) session.sugestoes = step.sugestoes;
        if (!isFirst && data) session.reacao = limpaReacao(data.reacao);
        let ack = cleanAck(data ? data.confirmacao : raw, [question, pergunta]);
        if (r.error || !ack || ack.length > 280 || !pricesKnown(ack, session.sheet)) {
            ack = isFirst ? "Oi! Eu sou o Dave, do BotAí, e vou criar seu assistente em poucos minutos." : understood ? "Anotado ✅" : "";
        }
        // a IA já se apresentou dentro da pergunta: não apresenta de novo ("Oi, eu sou o Dave" duas vezes)
        if (isFirst && /\bDave\b/.test(pergunta) && /\bDave\b/.test(ack)) ack = "";
        if (soPergunta) return pergunta; // reabriu um assunto do resumo: sem "Anotado" antes
        return ack ? `${ack}\n\n${pergunta}` : pergunta;
    }

    /**
     * O que o dono escreveu no site antes da conversa vira PALPITE (o Dave
     * confirma, nunca assume) e MEMÓRIA. Ex.: "Barbearia do Mala" → é barbearia?
     */
    async readSite(session) {
        const sheet = session.sheet;
        sheet.palpites ||= {};
        sheet.notas ||= [];
        const ramo = guessBranch(sheet.empresa || "");
        if (ramo) sheet.palpites.ramo = ramo;
        if (!String(sheet.dificuldades || "").trim()) return;

        const r = await this.llm.chat(
            [
                { role: "system", content: buildSiteReadingPrompt({ empresa: sheet.empresa || "", dificuldades: sheet.dificuldades }) },
                { role: "user", content: "Leia o formulário e devolva o JSON." },
            ],
            { maxTokens: 500, temperature: 0.1, reasoningEffort: this.reasoning }
        );
        const data = r.error ? null : parseJson(r.content);
        if (!data) return;
        const nomes = (v) => (Array.isArray(v) ? v : []).map((x) => String(x?.nome ?? x ?? "").trim().slice(0, 60)).filter(Boolean).slice(0, 10);
        if (!sheet.palpites.ramo && data.ramo) sheet.palpites.ramo = String(data.ramo).trim().toLowerCase().slice(0, 60);
        if (Number(data.equipe_tamanho) > 1) sheet.palpites.equipe = Math.round(Number(data.equipe_tamanho));
        if (nomes(data.servicos).length) sheet.palpites.servicos = nomes(data.servicos);
        if (nomes(data.produtos).length) sheet.palpites.produtos = nomes(data.produtos);
        if (nomes(data.profissionais).length) sheet.palpites.profissionais = nomes(data.profissionais);
        session.sheet = mergeSheet(sheet, { notas: data.notas });
    }

    /** Releitura das últimas falas do dono procurando o que a pergunta atual pede */
    async recover(session) {
        const anteriores = session.history
            .filter((m) => m.role === "user")
            .slice(0, -1) // a última é a própria reclamação
            .slice(-15)
            .map((m) => m.content)
            .join("\n---\n");
        if (!anteriores) return {};
        return this.extract(session, anteriores, { freeText: false });
    }

    async extract(session, text, { freeText = true } = {}) {
        const question = session.step?.goal || "";
        const prompt = buildDaveExtractionPrompt({
            sheet: session.sheet,
            question,
            profile: profileOf(session.sheet),
            stage: session.stage,
            palpite: session.step?.palpite || null,
        });
        const data = await this.llm.extract(
            [
                { role: "system", content: prompt },
                { role: "user", content: text },
            ],
            { reasoningEffort: this.reasoning, maxTokens: 900 }
        );
        const patch = data && typeof data === "object" ? data : {};

        // Campos de texto livre: se a IA não preencheu, a própria resposta vale
        // (evita o Dave repetir a mesma pergunta em looping)
        const key = session.step?.key || "";
        const answer = String(text).trim().slice(0, 400);
        if (freeText && answer && !patch.pular) {
            if (key.startsWith("extra:") && !patch.extras?.[session.step.extra]) {
                patch.extras = { ...(patch.extras || {}), [session.step.extra]: answer };
            }
            for (const field of ["endereco", "cancelamento", "tom", "proibicoes"]) {
                if (key === field && !patch[field]) patch[field] = answer;
            }
        }
        return patch;
    }

    /**
     * O dono está no RESUMO e não aprovou. Três casos:
     *   1. já mandou o dado novo ("o horário é até 19h", "tira a Ana") → aplicado; mostra o resumo atualizado
     *      (ou a pergunta que ficou faltando, ex.: depois de dar os nomes, quem faz o quê);
     *   2. disse O QUE quer mudar mas não o valor ("você não sabe o nome das minhas
     *      atendentes") → reabre aquele assunto e pergunta;
     *   3. não deu para entender ("quero mudar uma coisa") → pergunta o que, com atalhos.
     * Antes, os casos 2 e 3 repetiam o mesmo resumo para sempre.
     */
    async reviseSummary(session, patch) {
        const plano = fieldPlan(session.sheet, session.channel).map((f) => f.key);
        // "quero mudar uma coisa" / "não gostei" não dizem O QUE: a IA às vezes chuta um campo
        const vago = PEDIDO_VAGO.test(String(session.history.at(-1)?.content || "").trim());
        const ultima = String(session.history.at(-1)?.content || "");
        // resposta a "o que você quer mudar?" com uma palavra ("Horário", "A equipe"): o código entende sozinho
        const atalho = session.step?.key === "correcao" ? ASSUNTOS.find(([re]) => re.test(ultima))?.[1] : null;
        const pedido = CAMPOS_DO_RESUMO.includes(patch.mudar) ? patch.mudar : atalho;
        const campo = !vago && pedido && plano.includes(pedido) ? pedido : null;
        if (describePatch(patch)) {
            session.revisando = true;
            session.stage = "coletando";
            return this.advance(session, { understood: describePatch(patch), atualizou: true });
        }
        if (campo) {
            session.sheet.reabrir = campo;
            session.revisando = true;
            session.stage = "coletando";
            return this.advance(session, { soPergunta: true });
        }
        session.step = { type: "resumo", key: "correcao", goal: "O dono quer mudar algo no resumo. Descubra o quê (e o valor novo, se ele disser)." };
        session.sugestoes = ["A equipe", "Serviços e preços", "Horário"];
        return "Claro! O que você quer mudar? Pode falar do seu jeito, por exemplo: \"o horário de sábado é até 14h\" ou \"quero pôr o nome da equipe\".";
    }

    /** Se o planejador marcou um problema (ex.: horário invertido), limpa o campo para perguntar de novo */
    applyResets(session) {
        const step = session.step;
        if (step?.type !== "problema") return;
        for (const k of step.reset || []) session.sheet[k] = Array.isArray(session.sheet[k]) ? [] : null;
    }

    // ---------------------------------------------------------------- gerar, testar, ativar

    async build(session) {
        const config = sheetToClientConfig(session.sheet);
        session.config = config;
        session.clientId = config.id;
        const qa = await runBotQa(config, this.llm);
        session.qa = qa;

        if (!qa.ok) {
            session.stage = "revisao";
            const fails = qa.results.filter((r) => !r.ok).map((r) => `${r.id}: ${r.problems.join("; ")}`);
            console.warn(`⚠️  QA reprovou ${config.id}:`, fails);
            return `Criei o ${session.sheet.bot_nome}, mas meu teste de qualidade encontrou ${qa.total - qa.passed} ponto(s) para ajustar antes de te mostrar. Nossa equipe vai revisar e te avisa em breve 🔧`;
        }

        session.stage = "test-drive";
        session.testdrive = []; // bot novo: o teste recomeça do zero (a conversa velha confundia o bot recriado)
        session.sugestoes = ["Aprovado!", "Quero mudar uma coisa"];
        return `🎉 Seu assistente *${session.sheet.bot_nome}* está pronto e passou no nosso teste de qualidade (${qa.passed}/${qa.total})!

Agora é a sua vez: converse com o assistente ${session.channel === "site" ? "aqui ao lado" : "pelo link de teste"} *como se fosse um cliente seu* — pergunte preços, tente agendar, faça as perguntas que seus clientes fazem.

Quando estiver tudo certo, me diga "aprovado". Se quiser mudar algo, é só me dizer o quê.`;
    }

    /** Conversa de test-drive: o dono fala com o bot dele, sem cotas e sem trial */
    async testdrive(id, text, { rico = false } = {}) {
        const session = this.get(id);
        if (!session.config) throw new Error("O bot ainda não foi gerado");
        const builder = new PromptBuilder();
        builder.loadFromObject(session.config);
        const validator = new ResponseValidator(session.config);

        session.testdrive.push({ role: "user", content: text });
        const history = session.testdrive.slice(-LIMITS.historyMessages);
        let reply = "";
        let sugestoes = [];
        let reacao = null;
        for (let attempt = 0; attempt < 2 && !reply; attempt++) {
            const r = await this.llm.chat(
                [{ role: "system", content: builder.buildAgentPrompt(new Date(), { query: text }) }, ...history],
                { maxTokens: LIMITS.maxReplyTokens }
            );
            const v = validator.check(r.content);
            if (v.ok && v.human) reply = `Claro! 😊 Já chamei alguém da equipe de ${session.config.business.name}. Em instantes uma pessoa continua seu atendimento por aqui.`;
            else if (v.ok) {
                reply = v.text;
                sugestoes = v.sugestoes || [];
                reacao = v.reacao || null;
            }
        }
        reply ||= "Desculpe, não tenho essa informação no momento.";
        session.testdrive.push({ role: "assistant", content: reply });
        await this.save();
        // o bot criado também oferece respostas prontas e reage, igual a todos os nossos bots
        return { reply: rico ? reply : semMarcas(reply), sugestoes, reacao };
    }

    async activate(session) {
        const config = session.config;
        await fs.mkdir(this.clientsDir, { recursive: true });
        await fs.writeFile(path.join(this.clientsDir, `${config.id}.json`), JSON.stringify(config, null, 2) + "\n", "utf8");
        await this.db.saveClientConfig(config.id, config);
        const trial = await this.db.startTrial(config.id, config.business.phone);
        addClient(config.business.phone, config.id);

        const plan = getPlanLimits(config);
        if (!plan.priceBRL) {
            session.stage = "premium";
            return `✅ Aprovado! Como o seu caso é do plano Premium, nossa equipe vai finalizar a ativação com você pessoalmente. Já estão com seu cadastro completo 😊`;
        }
        const due = new Date(trial.expiresAt).toLocaleDateString("pt-BR");
        session.payment = { plan: plan.name, firstPayment: firstPaymentBRL(plan), dueDate: trial.expiresAt, status: "trial" };
        session.stage = "ativo";

        return `✅ Aprovado! O *${session.sheet.bot_nome}* está ativo e já atende no WhatsApp ${formatPhone(config.business.phone)}.

🎁 Você tem *7 dias grátis* (até ${due}).
💰 Depois, para continuar: um PIX de *R$ ${session.payment.firstPayment.toFixed(2).replace(".", ",")}* (plano ${plan.name}, proporcional ao primeiro mês), pago no site. Depois, R$ ${plan.priceBRL.toFixed(2).replace(".", ",")}/mês.
Sem fidelidade: se não quiser continuar, é só não pagar.

Vou te avisar antes do vencimento. Bom atendimento! 🚀`;
    }

    /** Sessão do WhatsApp: uma por telefone */
    async whatsapp(phone, text) {
        const id = `wa-${onlyDigits(phone)}`;
        if (!this.sessions()[id]) {
            const { reply } = await this.start({ channel: "whatsapp", id });
            return reply;
        }
        const { reply } = await this.message(id, text);
        return reply;
    }
}

function describePatch(patch = {}) {
    const keys = Object.keys(patch).filter((k) => !["pular", "confirmou_resumo", "confirmou", "mudar"].includes(k));
    if (!keys.length) return patch.pular ? "o dono preferiu pular essa" : "";
    return JSON.stringify(Object.fromEntries(keys.map((k) => [k, patch[k]]))).slice(0, 400);
}

function formatPhone(digits) {
    const d = onlyDigits(digits).replace(/^55/, "");
    return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d;
}

// ---------------------------------------------------------------- fala: conferências

/** Primeiro objeto JSON de um texto (tolera cercas e texto em volta) */
export function parseJson(text) {
    const m = String(text || "").match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
        const v = JSON.parse(m[0]);
        return v && typeof v === "object" ? v : null;
    } catch {
        return null;
    }
}

/** A pergunta escrita pela IA vale? Uma pergunta só, sobre o assunto, sem preço inventado. */
export function questionOk(pergunta, step) {
    const p = String(pergunta || "").trim();
    if (p.length < 8 || p.length > 300) return false;
    if ((p.match(/\?/g) || []).length !== 1) return false;
    if (!/\?[\s\p{Extended_Pictographic}\uFE0F]*$/u.test(p)) return false; // termina na pergunta
    if (/\bR\$/.test(p)) return false;
    if (!step?.topic) return false; // sem assunto conhecido (ex.: problema a esclarecer): usa a pronta
    return step.topic.test(p) || step.topic.test(normalize(p));
}

/**
 * Confirmação limpa: sem perguntas e sem ECO da pergunta (a IA copiava pedaços
 * como "Pode mandar com o preço e a duração de cada um." ou "(Se for online...)").
 */
export function cleanAck(ack, perguntas = []) {
    const palavras = (t) => new Set(normalize(t).match(/[a-z0-9]{4,}/g) || []);
    const alvo = perguntas.filter(Boolean).map(palavras);
    const ecoa = (frase) => {
        const w = [...palavras(frase)];
        if (!w.length) return false;
        return alvo.some((q) => w.filter((x) => q.has(x)).length / w.length >= 0.6);
    };
    return String(ack || "")
        .replace(/\([^)]*\)/g, (m) => (ecoa(m) ? "" : m))
        .split(/(?<=[.!?…✅])\s+|\n+/)
        .map((frase) => frase.trim())
        .filter((frase) => frase && !frase.includes("?") && !ecoa(frase))
        .join(" ")
        .replace(/\s{2,}/g, " ")
        .trim();
}

/** Todo preço citado na confirmação existe na ficha? (a IA não pode inventar preço) */
export function pricesKnown(text, sheet) {
    const citados = [...String(text || "").matchAll(/R\$\s*(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/g)].map((m) =>
        Number(m[1].replace(/\.(?=\d{3}\b)/g, "").replace(",", "."))
    );
    if (!citados.length) return true;
    const conhecidos = [...(sheet.servicos || []), ...(sheet.produtos || [])].map((i) => Number(i.preco)).filter((n) => n > 0);
    return citados.every((v) => conhecidos.some((k) => Math.abs(k - v) < 0.01));
}

/** Produto que o dono já disse que vende ("cera", "gel") nunca entra como serviço */
export function separaProdutos(patch, sheet) {
    const produtos = [...(sheet.palpites?.produtos || []), ...(sheet.produtos || []).map((p) => p.nome)].map((n) => normalize(n));
    if (!produtos.length || !Array.isArray(patch.servicos)) return patch;
    const ehProduto = (nome) => {
        const n = normalize(nome);
        return produtos.some((p) => p === n || p.split(/\s+/)[0] === n.split(/\s+/)[0]);
    };
    const mover = patch.servicos.filter((s) => s?.nome && ehProduto(s.nome));
    if (!mover.length) return patch;
    patch.servicos = patch.servicos.filter((s) => !mover.includes(s));
    patch.produtos = [...(patch.produtos || []), ...mover.map(({ nome, preco, descricao }) => ({ nome, preco, descricao }))];
    return patch;
}
