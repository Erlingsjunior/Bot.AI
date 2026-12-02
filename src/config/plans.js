/**
 * Planos e limites (ver docs/precificacao-e-protecao.md).
 * O JSON do cliente escolhe o plano com `plan: { id: "essencial" }` e pode
 * sobrescrever limites com `plan: { messagesPerMonth: 3000 }`.
 */
export const PLANS = {
    essencial: { name: "Essencial", priceBRL: 120, messagesPerMonth: 2000, maxItems: 30, maxProfessionals: 1 },
    profissional: { name: "Profissional", priceBRL: 197, messagesPerMonth: 6000, maxItems: 80, maxProfessionals: 5 },
    avancado: { name: "Avançado", priceBRL: 397, messagesPerMonth: 15000, maxItems: 300, maxProfessionals: 20 },
    // Premium: sob medida, com especialista humano. Preço por proposta.
    premium: { name: "Premium", priceBRL: null, messagesPerMonth: Infinity, maxItems: Infinity, maxProfessionals: Infinity },
};

/**
 * Até onde o Dave cria sozinho. Passou disso, ele NÃO recua: explica o
 * plano Premium e gera um card de lead para um especialista do BotAí.
 */
export const AUTOMATION_LIMITS = {
    maxItems: 300, // catálogo
    maxFaq: 40,
    maxProfessionals: 20,
    maxMessagesPerDay: 500,
    // sinais de operação complexa no que o dono escreve
    complexSignals:
        /\b(integra[çc][ãa]o|integrar|erp|crm|api|sistema pr[óo]prio|meu sistema|filia(l|is)|unidades|franquia|franqueados|v[áa]rios n[úu]meros|milhares de (produtos|itens|clientes|mensagens)|e-?commerce|marketplace|call ?center|central de atendimento)\b/i,
};

/** Plano recomendado pela complexidade e pelo volume (tabela de docs/precificacao-e-protecao.md) */
export function recommendPlan({ items = 0, professionals = 0, messagesPerDay = 0 } = {}) {
    const order = ["essencial", "profissional", "avancado"];
    const perMonth = messagesPerDay * 30;
    const fits = (id) => {
        const p = PLANS[id];
        return items <= p.maxItems && professionals <= p.maxProfessionals && perMonth <= p.messagesPerMonth;
    };
    return order.find(fits) || "premium";
}

/** Limites de proteção que valem para todos os planos */
export const LIMITS = {
    maxInputChars: 600, // mensagem maior → pede para resumir
    maxReplyTokens: 350, // a IA não consegue gerar textos longos (+50 da moldura JSON da decisão)
    historyMessages: 12, // só as últimas N mensagens vão para a IA
    storedMessages: 40, // máximo guardado por conversa
    messagesPerPhonePerDay: 60, // por pessoa, por negócio
    strikesToBlock: 3, // pedidos fora do escopo em 24h
    blockHours: 24,
    handoffPauseHours: 2, // bot fica em silêncio com quem pediu atendimento humano
};

export const TRIAL_DAYS = 7;

/** Primeiro pagamento: proporcional ao restante do primeiro mês (30 dias − trial) */
export function firstPaymentBRL(plan) {
    return Math.round(((plan.priceBRL * (30 - TRIAL_DAYS)) / 30) * 100) / 100;
}

/**
 * Modo de pagamento:
 *  - "simulado" (padrão, fase de testes): botão "Pagar" confirma na hora, nada é cobrado
 *  - "pix-manual": mostra a chave PIX do Erling; ele confirma no painel
 *  - "gateway": futuro (com CNPJ), confirmação automática por webhook
 */
export const PAYMENT_MODE = process.env.PAYMENT_MODE || "simulado";

export function getPlanLimits(config) {
    const base = PLANS[config?.plan?.id] || PLANS.essencial;
    return { ...base, ...(config?.plan || {}) };
}
