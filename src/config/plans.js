/**
 * Planos e limites (ver docs/precificacao-e-protecao.md, tabela aprovada em 02/12/2026).
 * O JSON do cliente escolhe o plano com `plan: { id: "bot" }` e pode
 * sobrescrever limites com `plan: { messagesPerMonth: 3000 }`.
 * Bot + Agenda, Bot + Suíte e Bot + Suíte IA abrem os módulos da Suíte T.I.Sunami.
 */
export const PLANS = {
    bot: {
        name: "Bot", priceBRL: 149, messagesPerMonth: 2000, maxItems: 30, maxProfessionals: 1,
        lembretesPorMes: 0, mensagensAtivasPorMes: 0, modulos: [],
    },
    agenda: {
        name: "Bot + Agenda", priceBRL: 249, messagesPerMonth: 3000, maxItems: 80, maxProfessionals: 3,
        lembretesPorMes: 300, mensagensAtivasPorMes: 0, modulos: ["agenda", "tarefas", "celular", "tema"],
    },
    suite: {
        name: "Bot + Suíte", priceBRL: 397, messagesPerMonth: 5000, maxItems: 300, maxProfessionals: 5,
        lembretesPorMes: 600, mensagensAtivasPorMes: 0,
        modulos: ["agenda", "tarefas", "catalogo", "caixa", "clientes", "memoria-cliente", "celular", "tema"],
    },
    suite_ia: {
        name: "Bot + Suíte IA", priceBRL: 597, messagesPerMonth: 10000, maxItems: 300, maxProfessionals: 10,
        // com profissionais extras (R$ 29 cada) chega a 20
        maxProfessionalsWithExtras: 20,
        lembretesPorMes: 1000, mensagensAtivasPorMes: 150,
        modulos: ["agenda", "tarefas", "catalogo", "caixa", "clientes", "memoria-cliente", "celular", "tema", "ia-nucleo", "ganchos-de-venda"],
    },
    // Premium: sob medida, com especialista humano. Preço por proposta.
    premium: { name: "Premium", priceBRL: null, messagesPerMonth: Infinity, maxItems: Infinity, maxProfessionals: Infinity },
};

/** Ids antigos (Essencial/Profissional/Avançado) continuam valendo nos JSON já criados */
export const PLAN_ALIASES = { essencial: "bot", profissional: "agenda", avancado: "suite" };

/** Extras avulsos de qualquer plano pago */
export const EXTRAS = {
    profissionalBRL: 29, // por profissional além do incluído
    respostas1000BRL: 39, // pacote de +1.000 respostas no mês
    mensagemAtivaMargem: 0.2, // mensagens ativas além da franquia: custo da Meta + 20%
    implantacaoSuiteBRL: 297, // opcional: importar planilhas de clientes e itens
    mesesGratisNoAnual: 2,
};

export function planById(id) {
    return PLANS[PLAN_ALIASES[id] || id] || null;
}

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
    const order = ["bot", "agenda", "suite", "suite_ia"];
    const perMonth = messagesPerDay * 30;
    const fits = (id) => {
        const p = PLANS[id];
        const maxProf = p.maxProfessionalsWithExtras || p.maxProfessionals;
        return items <= p.maxItems && professionals <= maxProf && perMonth <= p.messagesPerMonth;
    };
    return order.find(fits) || "premium";
}

/** Limites de proteção que valem para todos os planos */
export const LIMITS = {
    maxInputChars: 600, // mensagem maior → pede para resumir
    maxReplyTokens: 450, // a IA não consegue gerar textos longos (+150 da moldura JSON: decisão, sugestões, reação)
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
    const base = planById(config?.plan?.id) || PLANS.bot;
    return { ...base, ...(config?.plan || {}) };
}
