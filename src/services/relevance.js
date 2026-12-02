import { normalize } from "./branch-profiles.js";

/**
 * Seleção por relevância: em vez de mandar TODO o conhecimento do negócio em
 * cada mensagem (prompt enorme = resposta lenta no LLM local), manda só o que
 * tem a ver com a pergunta. Busca por palavras, sem custo de IA.
 */

const STOPWORDS = new Set(
    "a o e de da do das dos em no na nos nas um uma uns umas para pra por com sem que se ser sao sou voce voces vc vcs eu ele ela eles elas nos me te lhe isso isto esse essa este esta aqui ai la qual quais quanto quanta como onde quando porque mais menos muito pouco tem ter tenho fazem faz fazer pode podem posso sim nao ja ou mas tambem the and".split(
        " "
    )
);

/** Raiz simples: tira plural/variações comuns para "chatbots" casar com "chatbot" */
function stem(word) {
    return word.replace(/(oes|aes|ais|eis|ns|s)$/, "").replace(/(ando|endo|indo|ado|ido)$/, "");
}

export function keywords(text) {
    return [
        ...new Set(
            normalize(text)
                .split(/[^a-z0-9]+/)
                .filter((w) => w.length >= 3 && !STOPWORDS.has(w))
                .map(stem)
        ),
    ];
}

/**
 * Escolhe até `limit` itens mais relacionados à pergunta, mantendo a ordem original.
 * @param {any[]} items
 * @param {(item) => string} textOf   texto pesquisável de cada item
 * @param {string} query
 * @param {{ limit: number, always?: number }} opts  always = quantos dos primeiros vão sempre
 */
export function selectRelevant(items, textOf, query, { limit, always = 0 } = {}) {
    if (!items?.length || items.length <= limit) return items || [];
    const words = keywords(query);
    const scored = items.map((item, index) => {
        const hay = keywords(textOf(item));
        const score = words.reduce((s, w) => s + (hay.some((h) => h === w || (w.length >= 5 && (h.startsWith(w) || w.startsWith(h)))) ? 1 : 0), 0);
        return { item, index, score };
    });
    const fixed = scored.slice(0, always);
    const rest = scored
        .slice(always)
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .slice(0, Math.max(0, limit - always));
    // Só completa com os primeiros itens quando a mensagem não bate com nada
    // (ex.: "oi"): aí vai uma amostra geral, menor que o limite.
    const chosen = [...fixed, ...rest];
    if (!rest.length) {
        const fill = Math.max(fixed.length, Math.ceil(limit / 2));
        for (const s of scored) {
            if (chosen.length >= fill) break;
            if (!chosen.includes(s)) chosen.push(s);
        }
    }
    return chosen.sort((a, b) => a.index - b.index).map((s) => s.item);
}

/** Rodízio determinístico: frases da casa variam de pergunta para pergunta */
export function rotate(items, seedText, count) {
    if (!items?.length || items.length <= count) return items || [];
    let hash = 0;
    for (const ch of String(seedText)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    const start = hash % items.length;
    return Array.from({ length: count }, (_, i) => items[(start + i) % items.length]);
}
