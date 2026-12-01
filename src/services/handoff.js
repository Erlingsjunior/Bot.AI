import { randomUUID } from "crypto";
import { LIMITS } from "../config/plans.js";
import { contactKey } from "./database.js";

/**
 * CARDS DE ATENDIMENTO HUMANO
 *
 * Quando alguém pede para falar com uma pessoa (ou o Dave identifica um
 * cliente para o plano Premium), o sistema cria um card bem estruturado com
 * o resumo da conversa, o ponto em que parou e os dados da pessoa, e envia
 * para quem vai dar continuidade. Sempre com educação e rapidez.
 */

export const HUMAN_MARKER = "[ATENDIMENTO_HUMANO]";

const HUMAN_REQUEST = [
    /\b(falar|conversar|atendimento)\s+(com\s+)?((um|uma|o|a)\s+)?(algu[eé]m|pessoa|humano|atendente|dono|dona|gerente|respons[aá]vel)\b/i,
    /\b(me\s+)?(passa|transfere|chama|encaminha)\w*\s+(pra|para|pro)\s+(um|uma|o|a)?\s*(atendente|humano|pessoa|dono|dona|gerente|respons[aá]vel)\b/i,
    /\b(tem|h[aá])\s+(algu[eé]m|algum atendente|algum humano|uma pessoa)\s*(a[ií]|real|de verdade)?\s*\?/i,
    /\b(atendente humano|pessoa de verdade)\b|n[ãa]o quero (falar com )?(um )?(rob[ôo]|bot)/i,
];

/** Pedido de atendimento humano? (grátis, sem IA) */
export function isHumanRequest(text) {
    return HUMAN_REQUEST.some((re) => re.test(String(text || "")));
}

export class HandoffService {
    /**
     * @param {{ db, whatsapp, llm? }} deps  llm é opcional (resumo em 2 linhas)
     */
    constructor({ db, whatsapp, llm } = {}) {
        this.db = db;
        this.whatsapp = whatsapp;
        this.llm = llm;
    }

    cards() {
        return (this.db.data.cards ||= []);
    }

    pauses() {
        return (this.db.data.handoffPauses ||= {});
    }

    key(clientId, phone) {
        return `${clientId}:${contactKey(phone)}`;
    }

    /** O bot deve ficar em silêncio com essa pessoa (humano assumiu)? */
    isPaused(clientId, phone, now = new Date()) {
        const until = this.pauses()[this.key(clientId, phone)];
        return !!until && new Date(until) > now;
    }

    /**
     * Cria o card, envia para o responsável e (no atendimento) pausa o bot para essa pessoa.
     * @param {{
     *   kind: "atendimento"|"lead-premium",
     *   clientId, businessName, notifyPhone,
     *   contact: { phone, name? },
     *   stage: string,            // em que ponto a conversa parou
     *   data: object,             // dados já coletados
     *   history: {role, content}[],
     *   reason?: string,
     *   pause?: boolean
     * }} input
     */
    async createCard(input, now = new Date()) {
        const history = (input.history || []).slice(-10);
        const card = {
            id: randomUUID().slice(0, 8),
            createdAt: now.toISOString(),
            status: "aberto",
            kind: input.kind,
            clientId: input.clientId,
            businessName: input.businessName,
            contact: input.contact,
            stage: input.stage,
            reason: input.reason || null,
            data: cleanData(input.data),
            lastMessages: history.slice(-6),
            summary: await this.summarize(history, input),
            notified: false,
        };
        this.cards().push(card);

        if (input.pause) {
            this.pauses()[this.key(input.clientId, input.contact.phone)] = new Date(
                now.getTime() + LIMITS.handoffPauseHours * 3600 * 1000
            ).toISOString();
        }

        if (input.notifyPhone && this.whatsapp) {
            const sent = await this.whatsapp.send(input.notifyPhone, formatCard(card));
            card.notified = !!sent?.success;
        } else {
            console.warn(`⚠️  Card ${card.id} sem telefone para avisar (fica no painel)`);
        }
        await this.db.save();
        console.log(`🗂️  Card ${card.kind} ${card.id} criado para ${card.businessName}`);
        return card;
    }

    /** Resumo em 2-3 linhas pela IA; se falhar, usa as últimas mensagens */
    async summarize(history, input) {
        const fallback = history
            .filter((m) => m.role === "user")
            .slice(-3)
            .map((m) => `"${String(m.content).slice(0, 120)}"`)
            .join(" → ");
        if (!this.llm || !history.length) return fallback || "Sem mensagens anteriores.";
        try {
            const transcript = history.map((m) => `${m.role === "user" ? "CLIENTE" : "BOT"}: ${m.content}`).join("\n");
            const r = await this.llm.chat(
                [
                    {
                        role: "system",
                        content: `Resuma em no máximo 3 linhas, em português, para um atendente que vai continuar esta conversa: o que a pessoa quer, o que já foi resolvido e o que falta. Sem inventar nada. Contexto: ${input.kind === "lead-premium" ? "possível cliente do plano Premium do BotAí" : `atendimento de ${input.businessName}`}.`,
                    },
                    { role: "user", content: transcript.slice(-3000) },
                ],
                { maxTokens: 160, temperature: 0.2, reasoningEffort: "none" }
            );
            const text = String(r.content || "").trim();
            return !r.error && text ? text : fallback;
        } catch {
            return fallback;
        }
    }

    open(clientId) {
        return this.cards().filter((c) => c.status === "aberto" && (!clientId || c.clientId === clientId));
    }

    async close(cardId) {
        const card = this.cards().find((c) => c.id === cardId);
        if (!card) return false;
        card.status = "resolvido";
        card.closedAt = new Date().toISOString();
        await this.db.save();
        return true;
    }
}

function cleanData(data = {}) {
    const out = {};
    for (const [k, v] of Object.entries(data)) {
        if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) continue;
        if (typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length) continue;
        out[k] = v;
    }
    return out;
}

function formatValue(v) {
    if (Array.isArray(v)) {
        return v
            .slice(0, 8)
            .map((x) => (typeof x === "object" ? Object.values(x).filter((y) => y !== null && y !== undefined).join(" · ") : x))
            .join("; ") + (v.length > 8 ? `; ... (+${v.length - 8})` : "");
    }
    if (typeof v === "object") return Object.values(v).join("; ");
    return String(v);
}

/** Card formatado para WhatsApp */
export function formatCard(card) {
    const title = card.kind === "lead-premium" ? "💎 *LEAD PREMIUM — BotAí*" : "🙋 *PEDIDO DE ATENDIMENTO HUMANO*";
    const lines = [
        title,
        `🏢 ${card.businessName}`,
        `👤 ${card.contact.name || "Nome não informado"} · 📱 ${card.contact.phone}`,
        `📍 Parou em: ${card.stage}`,
    ];
    if (card.reason) lines.push(`🎯 Motivo: ${card.reason}`);
    lines.push("", `📝 *Resumo*`, card.summary);
    const entries = Object.entries(card.data);
    if (entries.length) {
        lines.push("", `📋 *Dados já coletados*`);
        for (const [k, v] of entries.slice(0, 15)) lines.push(`• ${k}: ${formatValue(v)}`);
    }
    if (card.lastMessages.length) {
        lines.push("", `💬 *Últimas mensagens*`);
        for (const m of card.lastMessages) lines.push(`${m.role === "user" ? "👤" : "🤖"} ${String(m.content).replace(/\s+/g, " ").slice(0, 160)}`);
    }
    lines.push("", `🆔 Card ${card.id} · ${new Date(card.createdAt).toLocaleString("pt-BR")}`);
    lines.push(card.kind === "lead-premium" ? "➡️ Entre em contato o quanto antes." : "➡️ Responda a pessoa direto pelo WhatsApp do negócio. O bot fica em silêncio com ela por algumas horas.");
    return lines.join("\n");
}
