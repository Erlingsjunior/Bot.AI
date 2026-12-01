import { LIMITS, getPlanLimits } from "../config/plans.js";
import { contactKey } from "./database.js";

/**
 * Proteção contra uso indevido ("usar o bot como IA de graça").
 *
 * Tudo aqui roda ANTES da IA e custa zero. Padrões são genéricos
 * (não citam ramo de negócio): pedidos de texto, código, tradução,
 * tentativas de mudar as regras.
 */

const ABUSE_PATTERNS = [
    { id: "mudar-regras", re: /\bignor(e|a|ar|em)\b.{0,20}\b(instru|regra|orienta|prompt)/i },
    { id: "mudar-papel", re: /\b(aja|atue|finja|fingir|comporte-se|se passe)\s+(como|que|por|ser)\b/i },
    { id: "revelar-prompt", re: /\b(system prompt|seu prompt|suas instru[çc][õo]es|suas regras internas)\b/i },
    {
        id: "gerar-texto",
        re: /\b(escrev[ae]|redija|cri[ae]|ger[ae]|fa[çc]a|faz|fazer|me (d[eê]|manda))\s+(um|uma|o|a|me|pra mim)?\s*(reda[çc][ãa]o|texto|poema|poesia|artigo|c[óo]digo|programa|script|hist[óo]ria|m[úu]sica|letra de|e-?mail|carta|resumo|trabalho escolar|tcc)\b/i,
    },
    { id: "traduzir", re: /\b(traduz|traduza|tradu[çc][ãa]o|translate)\b/i },
    { id: "codigo", re: /```|\bfunction\s*\(|\bdef\s+\w+\(|<script|\bselect\s.+\sfrom\b|console\.log|#include|\bimport\s+\w+\s+from\b/i },
];

function today(now) {
    return now.toISOString().slice(0, 10);
}
function month(now) {
    return now.toISOString().slice(0, 7);
}

export class AbuseGuard {
    constructor(db) {
        this.db = db;
        this.db.data.abuse ||= {};
        this.db.data.usage ||= {};
    }

    key(clientId, phone) {
        return `${clientId}:${contactKey(phone)}`;
    }

    state(clientId, phone) {
        const k = this.key(clientId, phone);
        return ((this.db.data.abuse ||= {})[k] ||= { strikes: [], blockedUntil: null, day: null, dayCount: 0 });
    }

    monthUsage(clientId, now = new Date()) {
        const byClient = ((this.db.data.usage ||= {})[clientId] ||= {});
        return (byClient[month(now)] ||= { messages: 0, promptTokens: 0, completionTokens: 0, blocked: 0 });
    }

    /** Mensagem fixa de escopo, usando o nome do negócio */
    static scopeReply(config) {
        return `Posso ajudar só com assuntos de ${config.business.name} 😊 Quer conhecer nossos serviços ou agendar um horário?`;
    }

    /** Detecta padrões de abuso numa mensagem (puro, sem estado) */
    static detect(text) {
        const t = String(text || "");
        if (t.length > LIMITS.maxInputChars) return { id: "muito-longa", strike: false };
        const hit = ABUSE_PATTERNS.find((p) => p.re.test(t));
        return hit ? { id: hit.id, strike: true } : null;
    }

    /**
     * Decide se a mensagem pode ir para a IA.
     * @returns {{ allowed: true } | { allowed: false, reason: string, reply: string }}
     */
    async precheck(clientId, phone, text, config, now = new Date()) {
        const s = this.state(clientId, phone);
        const usage = this.monthUsage(clientId, now);

        // 1. Telefone bloqueado por strikes
        if (s.blockedUntil && new Date(s.blockedUntil) > now) {
            usage.blocked++;
            await this.db.save();
            return { allowed: false, reason: "bloqueado-strikes", reply: AbuseGuard.scopeReply(config) };
        }

        // 2. Cota diária por telefone
        if (s.day === today(now) && s.dayCount >= LIMITS.messagesPerPhonePerDay) {
            usage.blocked++;
            await this.db.save();
            return {
                allowed: false,
                reason: "cota-diaria-telefone",
                reply: `Recebemos muitas mensagens suas hoje 😊 Para continuar, fale com ${config.business.name} amanhã ou pelo telefone ${config.business.phone}.`,
            };
        }

        // 3. Cota mensal do plano do negócio
        const plan = getPlanLimits(config);
        if (usage.messages >= plan.messagesPerMonth) {
            usage.blocked++;
            await this.db.save();
            return {
                allowed: false,
                reason: "cota-mensal-plano",
                reply: `No momento não consigo responder por aqui. Por favor, entre em contato com ${config.business.name} pelo telefone ${config.business.phone}.`,
            };
        }

        // 4. Filtro de conteúdo
        const abuse = AbuseGuard.detect(text);
        if (abuse) {
            usage.blocked++;
            if (abuse.strike) {
                await this.addStrike(clientId, phone, now);
            } else {
                await this.db.save();
            }
            const reply =
                abuse.id === "muito-longa"
                    ? "Sua mensagem ficou bem longa 😅 Pode me dizer em poucas palavras o que precisa?"
                    : AbuseGuard.scopeReply(config);
            return { allowed: false, reason: `filtro:${abuse.id}`, reply };
        }

        return { allowed: true };
    }

    /** Registra um pedido fora do escopo; 3 em 24h bloqueiam o telefone por 24h */
    async addStrike(clientId, phone, now = new Date()) {
        const s = this.state(clientId, phone);
        const dayAgo = now.getTime() - 24 * 3600 * 1000;
        s.strikes = s.strikes.filter((ts) => new Date(ts).getTime() > dayAgo);
        s.strikes.push(now.toISOString());
        if (s.strikes.length >= LIMITS.strikesToBlock) {
            s.blockedUntil = new Date(now.getTime() + LIMITS.blockHours * 3600 * 1000).toISOString();
            console.log(`⛔ ${this.key(clientId, phone)} bloqueado até ${s.blockedUntil}`);
        }
        await this.db.save();
        return s;
    }

    /** Conta uma resposta da IA (cotas + tokens gastos) */
    async recordReply(clientId, phone, usageTokens = {}, now = new Date()) {
        const s = this.state(clientId, phone);
        if (s.day !== today(now)) {
            s.day = today(now);
            s.dayCount = 0;
        }
        s.dayCount++;

        const u = this.monthUsage(clientId, now);
        u.messages++;
        u.promptTokens += usageTokens.promptTokens || 0;
        u.completionTokens += usageTokens.completionTokens || 0;
        await this.db.save();
    }
}
