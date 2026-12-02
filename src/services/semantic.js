/**
 * BUSCA POR SIGNIFICADO (embeddings): escolhe o conhecimento e o FAQ que vão
 * no prompt pelo SENTIDO da pergunta, não por palavras iguais.
 * "atendente virtual no meu zap" encontra "Chatbots: SIM..." mesmo sem
 * nenhuma palavra em comum.
 *
 * - Modelo de embeddings local (LM Studio, nomic-embed-text): rápido e grátis.
 * - Os textos do negócio são vetorizados UMA vez e ficam em memória
 *   (só o texto novo é calculado de novo quando o dono edita a config).
 * - Se o modelo de embeddings não responder, devolve null e o prompt-builder
 *   usa a busca por palavras: o atendimento nunca para por causa disto.
 */

const EMBED_URL = (process.env.EMBEDDINGS_URL || process.env.LM_STUDIO_URL || "http://localhost:1234/v1").replace(/\/$/, "");
const EMBED_MODEL = process.env.EMBEDDINGS_MODEL || "text-embedding-nomic-embed-text-v1.5";
// Na hora da mensagem só a PERGUNTA é vetorizada: se a placa estiver ocupada,
// melhor seguir com a busca por palavras do que atrasar a resposta.
const QUERY_TIMEOUT_MS = Number(process.env.EMBEDDINGS_TIMEOUT_MS) || 1500;
const WARM_TIMEOUT_MS = 60_000;
const RETRY_AFTER_MS = 60_000; // depois de uma falha, tenta de novo só daqui a 1 min

export function cosine(a, b) {
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Chamada HTTP ao endpoint /embeddings (compatível com OpenAI) */
export async function embedHttp(texts, { timeoutMs = QUERY_TIMEOUT_MS } = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const res = await fetch(`${EMBED_URL}/embeddings`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer lm-studio" },
            body: JSON.stringify({ model: EMBED_MODEL, input: texts, encoding_format: "float" }),
            signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`embeddings HTTP ${res.status}`);
        const json = await res.json();
        const vectors = json.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
        if (vectors.some((v) => !Array.isArray(v) || v.some((x) => !Number.isFinite(x)))) throw new Error("embeddings inválidos");
        return vectors;
    } finally {
        clearTimeout(timer);
    }
}

export class SemanticIndex {
    /** @param {{ embed?: (texts: string[]) => Promise<number[][]> }} [deps] */
    constructor({ embed = embedHttp } = {}) {
        this.embed = embed;
        this.cache = new Map(); // texto do documento → vetor
        this.warming = new Map(); // texto → promessa em andamento
        this.downUntil = 0;
    }

    /**
     * Vetoriza os documentos em SEGUNDO PLANO (sem prazo curto). Chamado quando
     * o cliente carrega; a mensagem nunca espera por isto.
     */
    warm(docs) {
        const missing = [...new Set(docs.filter((d) => !this.cache.has(d) && !this.warming.has(d)))];
        const jobs = [];
        for (let i = 0; i < missing.length; i += 64) {
            const batch = missing.slice(i, i + 64);
            const job = this.embed(
                batch.map((d) => `search_document: ${d}`),
                { timeoutMs: WARM_TIMEOUT_MS }
            )
                .then((vectors) => batch.forEach((d, j) => this.cache.set(d, vectors[j])))
                .catch((error) => console.warn(`⚠️  Não deu para preparar a busca por significado: ${error.message}`))
                .finally(() => batch.forEach((d) => this.warming.delete(d)));
            batch.forEach((d) => this.warming.set(d, job));
            jobs.push(job);
        }
        return Promise.all(jobs);
    }

    get available() {
        return Date.now() >= this.downUntil;
    }


    /**
     * Ordena `items` pela proximidade de sentido com `query`.
     * @returns {Promise<number[] | null>} índices do mais para o menos parecido; null se indisponível
     */
    async rank(items, textOf, query) {
        if (!items?.length || !String(query || "").trim() || !this.available) return null;
        try {
            const docs = items.map(textOf);
            // Documentos ainda não prontos: prepara em segundo plano e, desta
            // vez, fica a busca por palavras (sem atrasar a resposta).
            if (docs.some((d) => !this.cache.has(d))) {
                this.warm(docs);
                return null;
            }
            const [q] = await this.embed([`search_query: ${query}`]);
            const vectors = docs.map((d) => this.cache.get(d));
            return vectors
                .map((v, index) => ({ index, score: cosine(q, v) }))
                .sort((a, b) => b.score - a.score)
                .map((s) => s.index);
        } catch (error) {
            this.downUntil = Date.now() + RETRY_AFTER_MS;
            console.warn(`⚠️  Busca por significado indisponível (${error.message}); usando busca por palavras`);
            return null;
        }
    }

    /**
     * Seleção para o prompt: os `limit` itens mais próximos (os `always`
     * primeiros vão sempre), na ordem original da config.
     * @returns {Promise<any[] | null>}
     */
    async select(items, textOf, query, { limit, always = 0 }) {
        if (!items?.length || items.length <= limit) return items || [];
        const order = await this.rank(items, textOf, query);
        if (!order) return null;
        const chosen = new Set(items.slice(0, always).map((_, i) => i));
        for (const i of order) {
            if (chosen.size >= limit) break;
            chosen.add(i);
        }
        return [...chosen].sort((a, b) => a - b).map((i) => items[i]);
    }
}

/** Índice único do processo (o cache serve a todos os clientes) */
export const semanticIndex = new SemanticIndex();
