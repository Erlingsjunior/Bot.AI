import { parseDecision } from "./decision.js";
import { limitesDaSemana } from "../config/horario.js";

/**
 * Validador anti-alucinação em tempo real.
 *
 * Confere CADA resposta da IA contra a config do negócio antes de enviar.
 * Nada aqui é específico de ramo: tudo é derivado do JSON do cliente.
 *
 * Severidades:
 *  - "bloqueio": a resposta não pode sair (a IA tenta de novo / resposta segura)
 *  - "aviso":    sai, mas é registrado em log para análise
 */

const NEGATION = /\b(n[ãa]o|infelizmente|nenhum|fechad|sem atendimento)/i;

/** Converte "R$ 50", "R$ 50,00", "R$ 50.00", "R$ 1.200,00" em número */
export function parsePrices(text) {
    return [...text.matchAll(/R\$\s*(\d+(?:\.\d{3})*(?:[.,]\d{1,2})?)/g)].map((m) => {
        const v = m[1];
        if (/^\d+\.\d{1,2}$/.test(v)) return Number(v);
        return Number(v.replace(/\./g, "").replace(",", "."));
    });
}

/** Horários citados: "14:30", "14h", "14h30", "às 9h" → minutos desde 00:00 */
export function parseTimes(text) {
    const out = [];
    // (?!...) evita "8horas"; permite "14h30min"
    for (const m of text.matchAll(/\b([01]?\d|2[0-3])(?::([0-5]\d)|h([0-5]\d)?)(?![\da-ln-zà-ú])/gi)) {
        const h = Number(m[1]);
        const min = Number(m[2] ?? m[3] ?? 0);
        out.push({ raw: m[0], minutes: h * 60 + min, index: m.index });
    }
    return out;
}

function toMinutes(hhmm) {
    const [h, m] = String(hhmm).split(":").map(Number);
    return h * 60 + (m || 0);
}

/** Frase (entre pontuações) que contém a posição index */
function sentenceAround(text, index) {
    const start = Math.max(text.lastIndexOf(".", index), text.lastIndexOf("!", index), text.lastIndexOf("?", index), text.lastIndexOf("\n", index)) + 1;
    const ends = [".", "!", "?", "\n"].map((c) => text.indexOf(c, index)).filter((i) => i >= 0);
    const end = ends.length ? Math.min(...ends) : text.length;
    return text.slice(start, end);
}

export class ResponseValidator {
    constructor(config) {
        this.config = config;
        this.allowedPrices = this.buildAllowedPrices();
        this.ownerText = this.buildOwnerText();
    }

    /**
     * Tudo que o dono escreveu sobre o negócio, em minúsculas. Serve para não
     * bloquear como "invenção" uma oferta que está nos próprios dados
     * (ex.: um teste grátis descrito no FAQ ou no catálogo).
     */
    buildOwnerText() {
        const c = this.config;
        return JSON.stringify([
            c.business?.description,
            c.ai?.focus,
            c.ai?.faq,
            c.ai?.knowledge,
            c.services,
            c.products,
            c.sales,
        ]).toLowerCase();
    }

    /** Preços válidos: cada serviço + somas de 2 e 3 serviços (totais e combos) */
    buildAllowedPrices() {
        const prices = (this.config.services || []).map((s) => Number(s.price || 0));
        const allowed = new Set([0, ...prices]);
        for (let i = 0; i < prices.length; i++) {
            for (let j = i; j < prices.length; j++) {
                allowed.add(round(prices[i] + prices[j]));
                if (prices.length > 30) continue; // trios só em listas pequenas
                for (let k = j; k < prices.length; k++) {
                    allowed.add(round(prices[i] + prices[j] + prices[k]));
                }
            }
        }
        // Produtos: preço unitário e quantidades de 1 a 5; pares se o catálogo for pequeno
        const products = (this.config.products || []).map((p) => Number(p.price || 0));
        for (const p of products) {
            for (let q = 1; q <= 5; q++) allowed.add(round(p * q));
        }
        if (products.length <= 60) {
            const all = [...prices, ...products];
            for (let i = 0; i < all.length; i++) {
                for (let j = i; j < all.length; j++) allowed.add(round(all[i] + all[j]));
            }
        }
        return allowed;
    }

    /**
     * Analisa a resposta.
     * @returns {{ text: string, outOfScope: boolean, human: boolean, route: string|null, format: string,
     *             problems: {type, severity, detail}[], ok: boolean }}
     */
    check(raw) {
        const problems = [];
        let text = String(raw ?? "");

        // 1. Vazamento de raciocínio interno: remove e registra
        if (/<\/?think>/i.test(text)) {
            text = text.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/<\/?think>/gi, "");
            problems.push({ type: "raciocinio-vazado", severity: "aviso", detail: "tag <think> removida" });
        }
        text = text.trim();

        // 2. Decisão da IA (JSON) — ou texto puro com marcadores, no formato antigo
        const decision = parseDecision(text, this.config);
        text = decision.resposta;
        const outOfScope = decision.acao === "fora_do_escopo";
        const human = decision.acao === "chamar_humano";
        const route = decision.acao === "encaminhar" ? decision.destino : null;
        const meta = { outOfScope, human, route, format: decision.formato, sugestoes: decision.sugestoes || [], reacao: decision.reacao || null, expressao: decision.expressao || null, expressoes: decision.expressoes || null };

        // Chamar uma pessoa não precisa de texto: o sistema responde ao cliente
        if (human) return { text, ...meta, problems, ok: true };

        if (!text) {
            problems.push({ type: "vazia", severity: "bloqueio", detail: "resposta vazia" });
            return { text, ...meta, problems, ok: false };
        }

        // 3. Preços inventados
        for (const p of parsePrices(text)) {
            if (!this.allowedPrices.has(round(p))) {
                problems.push({ type: "preco-inventado", severity: "bloqueio", detail: `R$ ${p} não existe na lista` });
            }
        }

        // 4. Desconto/promoção sem estar configurado
        if (!this.config.discounts?.length) {
            const offers = text.match(/\d+\s*%|\bdesconto de\b|\bpromo[çc][ãa]o de\b|\bgr[áa]tis\b/gi) || [];
            const invented = offers.filter((o) => !this.ownerText.includes(o.toLowerCase().replace(/\s+/g, " ")));
            if (invented.length && !NEGATION.test(text)) {
                problems.push({ type: "desconto-inventado", severity: "bloqueio", detail: "ofereceu desconto/promoção não configurado" });
            }
        }

        // 5. Horário oferecido fora do funcionamento (ignora frases de negação)
        // com dias de horário diferente, confere pelo mais amplo da semana (a frase nem sempre diz o dia)
        const hours = limitesDaSemana(this.config.schedule);
        if (hours) {
            const open = toMinutes(hours.start);
            const close = toMinutes(hours.end);
            for (const t of parseTimes(text)) {
                if (t.minutes < open || t.minutes > close) {
                    const sentence = sentenceAround(text, t.index);
                    const isDuration = /\b(dura|duração|leva|tempo de)\b/i.test(sentence);
                    if (!isDuration && !NEGATION.test(sentence)) {
                        problems.push({ type: "horario-fora", severity: "bloqueio", detail: `ofereceu ${t.raw}, funcionamento ${hours.start}-${hours.end}` });
                    }
                }
            }
        }

        // 6. Profissionais quando o negócio não tem escolha de profissional
        if (!this.config.professionals?.enabled) {
            if (/\b(prefere algum[ae]? profissional|com qual profissional|qual profissional)\b/i.test(text)) {
                problems.push({ type: "profissional-inventado", severity: "bloqueio", detail: "perguntou profissional sem haver profissionais" });
            }
        }

        // 7. Estilo (não bloqueia)
        const questions = (text.match(/\?/g) || []).length;
        if (questions > 1) {
            problems.push({ type: "varias-perguntas", severity: "aviso", detail: `${questions} perguntas` });
        }
        if (text.length > 600) {
            problems.push({ type: "longa", severity: "aviso", detail: `${text.length} caracteres` });
        }

        const ok = !problems.some((p) => p.severity === "bloqueio");
        return { text, ...meta, problems, ok };
    }

    /** Mensagem para a IA corrigir a própria resposta na nova tentativa */
    static correctionNote(problems) {
        const list = problems
            .filter((p) => p.severity === "bloqueio")
            .map((p) => `- ${p.detail}`)
            .join("\n");
        return `Sua resposta anterior foi BLOQUEADA porque:\n${list}\nResponda de novo usando SOMENTE os dados do negócio. Se não souber, diga que não tem essa informação.`;
    }
}

function round(n) {
    return Math.round(n * 100) / 100;
}
