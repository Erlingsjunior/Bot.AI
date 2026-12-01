/**
 * Planos e limites (ver docs/precificacao-e-protecao.md).
 * O JSON do cliente escolhe o plano com `plan: { id: "essencial" }` e pode
 * sobrescrever limites com `plan: { messagesPerMonth: 3000 }`.
 */
export const PLANS = {
    essencial: { name: "Essencial", priceBRL: 120, messagesPerMonth: 2000 },
    profissional: { name: "Profissional", priceBRL: 197, messagesPerMonth: 6000 },
    avancado: { name: "Avançado", priceBRL: 397, messagesPerMonth: 15000 },
};

/** Limites de proteção que valem para todos os planos */
export const LIMITS = {
    maxInputChars: 600, // mensagem maior → pede para resumir
    maxReplyTokens: 300, // a IA não consegue gerar textos longos
    historyMessages: 12, // só as últimas N mensagens vão para a IA
    storedMessages: 40, // máximo guardado por conversa
    messagesPerPhonePerDay: 60, // por pessoa, por negócio
    strikesToBlock: 3, // pedidos fora do escopo em 24h
    blockHours: 24,
};

export function getPlanLimits(config) {
    const base = PLANS[config?.plan?.id] || PLANS.essencial;
    return { ...base, ...(config?.plan || {}) };
}
