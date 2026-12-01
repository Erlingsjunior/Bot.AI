import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import {
    emptySheet, mergeSheet, nextStep, progress, buildSummary, sheetToClientConfig, profileOf, onlyDigits,
    premiumSignals, planFor,
} from "./sheet.js";
import { HandoffService, isHumanRequest } from "../handoff.js";
import { compactSheet } from "../../config/prompt-onboarding.js";
import { buildSpeechPrompt, buildDaveExtractionPrompt } from "../../config/prompt-onboarding.js";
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
const CHANGE = /\b(mas|s[óo] que|mud(a|ar|e)|troc(a|ar|e)|corrig|errad|alter(a|ar|e)|faltou|n[ãa]o gostei)\b/i;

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
        const reply = await this.advance(session, { isFirst: true });
        await this.save();
        return { session: this.view(session), reply };
    }

    // ---------------------------------------------------------------- mensagens

    async message(id, text) {
        const session = this.get(id);
        session.history.push({ role: "user", content: text });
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
            const patch = await this.extract(session, text);
            this.applyResets(session); // limpa o campo com problema ANTES de juntar a correção
            session.sheet = mergeSheet(session.sheet, patch, session.step?.key);
            const premium = await this.checkPremium(session);
            if (premium) {
                reply = `${premium}\n\n${await this.advance(session, { understood: describePatch(patch) })}`;
                session.history.push({ role: "assistant", content: reply });
                await this.save();
                return { session: this.view(session), reply };
            }

            if (session.stage === "resumo" && patch.confirmou_resumo === true && nextStep(session.sheet, session.channel).type === "resumo") {
                reply = await this.build(session);
            } else {
                session.stage = "coletando";
                reply = await this.advance(session, { understood: describePatch(patch) });
            }
        } else if (session.stage === "test-drive") {
            if (APPROVAL.test(text) && !CHANGE.test(text)) {
                reply = await this.activate(session);
            } else {
                // pedido de ajuste: volta a coletar com a correção aplicada
                const patch = await this.extract(session, text);
                session.sheet = mergeSheet(session.sheet, patch, null);
                session.stage = "coletando";
                reply = await this.advance(session, { understood: describePatch(patch) });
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

    async advance(session, { isFirst = false, understood = "" } = {}) {
        let step = nextStep(session.sheet, session.channel);

        // TRAVA ANTI-LOOPING: mesma pergunta 3x sem avançar
        session.attempts ||= {};
        if (step.type !== "resumo") {
            session.attempts[step.key] = (session.attempts[step.key] || 0) + 1;
            if (session.attempts[step.key] >= 3) {
                if (!REQUIRED_STEPS.test(step.key)) {
                    console.warn(`↪️  Pulando "${step.key}" após 3 tentativas`);
                    session.sheet.skipped[step.key] = true;
                    return this.advance(session, { isFirst, understood });
                }
                step = { ...step, goal: `${step.goal} Dê um EXEMPLO de resposta para facilitar (ex.: "${EXAMPLES[step.key] || "responda em uma frase curta"}").` };
            }
        }
        session.step = step;
        if (step.type === "resumo") {
            session.stage = "resumo";
            return `Perfeito, tenho tudo o que preciso! ✅\n\n${buildSummary(session.sheet)}`;
        }
        return this.speak(session, step, { isFirst, understood });
    }

    async speak(session, step, { isFirst, understood }) {
        const prompt = buildSpeechPrompt({ sheet: session.sheet, goal: step.goal, understood, isFirst, channel: session.channel });
        const r = await this.llm.chat(
            [{ role: "system", content: prompt }, ...session.history.slice(-6)],
            { maxTokens: 300, temperature: 0.5, reasoningEffort: this.reasoning }
        );
        const text = String(r.content || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
        const questions = (text.match(/\?/g) || []).length;
        if (r.error || !text || questions > 1 || text.length > 600 || /\bR\$/.test(text)) {
            // fala fora do padrão: usa a pergunta pronta (nunca deixa o dono sem resposta)
            const ack = understood ? "Anotado ✅ " : isFirst ? "Oi! Eu sou o Dave, do BotAí, e vou criar seu assistente em poucos minutos. " : "";
            return `${ack}${step.fallback}`;
        }
        return text;
    }

    async extract(session, text) {
        const question = session.step?.goal || "";
        const prompt = buildDaveExtractionPrompt({
            sheet: session.sheet,
            question,
            profile: profileOf(session.sheet),
            stage: session.stage,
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
        if (answer && !patch.pular) {
            if (key.startsWith("extra:") && !patch.extras?.[session.step.extra]) {
                patch.extras = { ...(patch.extras || {}), [session.step.extra]: answer };
            }
            for (const field of ["endereco", "cancelamento", "tom", "proibicoes"]) {
                if (key === field && !patch[field]) patch[field] = answer;
            }
        }
        return patch;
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
        return `🎉 O *${session.sheet.bot_nome}* está pronto e passou no nosso teste de qualidade (${qa.passed}/${qa.total})!

Agora é a sua vez: converse com ele ${session.channel === "site" ? "aqui ao lado" : "pelo link de teste"} *como se fosse um cliente seu* — pergunte preços, tente agendar, faça as perguntas que seus clientes fazem.

Quando estiver tudo certo, me diga "aprovado". Se quiser mudar algo, é só me dizer o quê.`;
    }

    /** Conversa de test-drive: o dono fala com o bot dele, sem cotas e sem trial */
    async testdrive(id, text) {
        const session = this.get(id);
        if (!session.config) throw new Error("O bot ainda não foi gerado");
        const builder = new PromptBuilder();
        builder.loadFromObject(session.config);
        const validator = new ResponseValidator(session.config);

        session.testdrive.push({ role: "user", content: text });
        const history = session.testdrive.slice(-LIMITS.historyMessages);
        let reply = "";
        for (let attempt = 0; attempt < 2 && !reply; attempt++) {
            const r = await this.llm.chat(
                [{ role: "system", content: builder.buildAgentPrompt(new Date(), { query: text }) }, ...history],
                { maxTokens: LIMITS.maxReplyTokens }
            );
            const v = validator.check(r.content);
            if (v.ok) reply = v.text;
        }
        reply ||= "Desculpe, não tenho essa informação no momento.";
        session.testdrive.push({ role: "assistant", content: reply });
        await this.save();
        return { reply };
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
    const keys = Object.keys(patch).filter((k) => !["pular", "confirmou_resumo"].includes(k));
    if (!keys.length) return patch.pular ? "o dono preferiu pular essa" : "";
    return JSON.stringify(Object.fromEntries(keys.map((k) => [k, patch[k]]))).slice(0, 400);
}

function formatPhone(digits) {
    const d = onlyDigits(digits).replace(/^55/, "");
    return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d;
}
