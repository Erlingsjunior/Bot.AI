/**
 * RESISTÊNCIA DO MOTOR: fila de chamadas ao modelo e proteção de memória.
 *
 * - Fila: no máximo LLM_MAX_CONCURRENT chamadas ao mesmo tempo (o que o
 *   LM Studio aguenta, igual ao "Parallel" dele). As outras ESPERAM a vez,
 *   em ordem, em vez de falhar.
 * - Memória: antes de enviar, confere se prompt + histórico + resposta cabem
 *   no contexto de UMA conversa do modelo; se não couber, corta as mensagens
 *   mais antigas do histórico (o prompt do negócio e a última mensagem ficam).
 */

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

export const QUEUE_LIMITS = {
    maxConcurrent: num(process.env.LLM_MAX_CONCURRENT, 2),
    // Abaixo dos ~100 s em que o túnel da Cloudflare desiste: melhor a
    // mensagem educada do que o site mostrar "fora do ar"
    maxWaitMs: num(process.env.LLM_MAX_WAIT_MS, 45_000),
    maxQueue: num(process.env.LLM_MAX_QUEUE, 500),
    // Contexto de UMA conversa = contexto do modelo ÷ Parallel (16384 ÷ 2)
    contextPerSlot: num(process.env.LLM_CONTEXT_PER_SLOT, 8192),
};

export class QueueFullError extends Error {
    constructor(msg) {
        super(msg);
        this.code = "FILA";
    }
}

/** Fila justa (FIFO) com limite de concorrência e tempo máximo de espera */
export class LLMQueue {
    constructor({ maxConcurrent, maxWaitMs, maxQueue } = QUEUE_LIMITS) {
        this.max = maxConcurrent;
        this.maxWaitMs = maxWaitMs;
        this.maxQueue = maxQueue;
        this.running = 0;
        this.waiting = [];
        this.stats = { atendidas: 0, esperaram: 0, recusadas: 0, maiorFila: 0 };
    }

    /** Executa `task` quando houver vaga. Lança QueueFullError se a fila lotar ou a espera estourar. */
    async run(task) {
        if (this.running >= this.max) {
            if (this.waiting.length >= this.maxQueue) {
                this.stats.recusadas++;
                throw new QueueFullError("fila cheia");
            }
            this.stats.esperaram++;
            await new Promise((resolve, reject) => {
                const item = { resolve, reject };
                item.timer = setTimeout(() => {
                    this.waiting = this.waiting.filter((w) => w !== item);
                    this.stats.recusadas++;
                    reject(new QueueFullError("espera passou do limite"));
                }, this.maxWaitMs);
                this.waiting.push(item);
                this.stats.maiorFila = Math.max(this.stats.maiorFila, this.waiting.length);
            });
        } else {
            this.running++;
        }
        try {
            return await task();
        } finally {
            this.stats.atendidas++;
            const next = this.waiting.shift();
            if (next) {
                clearTimeout(next.timer);
                next.resolve(); // a vaga passa direto para o próximo
            } else {
                this.running--;
            }
        }
    }

    snapshot() {
        return { emAndamento: this.running, naFila: this.waiting.length, ...this.stats };
    }
}

/** Fila única do processo: todo LLMService usa a mesma */
export const llmQueue = new LLMQueue();

// ---------------------------------------------------------------- memória

/** Estimativa conservadora de tokens em português (~3,2 caracteres por token) */
export function estimateTokens(text) {
    return Math.ceil(String(text ?? "").length / 3.2);
}

function messagesTokens(messages) {
    return messages.reduce((s, m) => s + estimateTokens(m.content) + 4, 0);
}

/**
 * Garante que prompt + histórico + resposta caibam em `budget` tokens.
 * Mantém a 1ª mensagem (prompt do sistema) e a última (pergunta atual);
 * remove as mais antigas do meio até caber.
 * @returns {{ messages, trimmed: number }}
 */
export function fitToContext(messages, maxTokens, budget = QUEUE_LIMITS.contextPerSlot) {
    const margin = 256;
    if (messages.length <= 2) return { messages, trimmed: 0 };
    const first = messages[0].role === "system" ? [messages[0]] : [];
    let middle = messages.slice(first.length, -1);
    const last = messages[messages.length - 1];
    let trimmed = 0;
    while (middle.length && messagesTokens([...first, ...middle, last]) + maxTokens + margin > budget) {
        middle = middle.slice(1);
        trimmed++;
    }
    return { messages: [...first, ...middle, last], trimmed };
}

/** O erro veio de contexto estourado? (mensagens variam entre servidores) */
export function isContextError(error) {
    return /context (size|length)|exceed|too many tokens|maximum context/i.test(String(error?.message || error));
}
