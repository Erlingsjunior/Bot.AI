/**
 * TRAVA DA API PAGA (decisão do Erling, 05/12/2026).
 *
 * A API paga da Anthropic (ANTHROPIC_API_KEY) fica SÓ para o produto no ar (o agente
 * respondendo os colaboradores). Colheita, verificação e juiz são trabalho de
 * desenvolvimento: a pesquisa e a conferência das receitas são feitas nas sessões
 * de trabalho com o Claude, e o resultado é gravado direto nos arquivos de receitas.
 *
 * Os scripts que chamam a API (colher.js, verificar.js, avaliar.js --juiz) só rodam
 * com permissão explícita:   PERMITIR_API_PAGA=1 node scripts/conhecimento/...
 * E, mesmo assim, usam o modelo mais barato por padrão.
 */

export const MODELO_BARATO = "claude-haiku-5-5";

// US$ por milhão de tokens (entrada, saída) — tabela de 2026-11
export const PRECOS = {
    "claude-haiku-5-5": [0.1, 0.5],
    "claude-sonnet-5-5": [2, 10],
    "claude-opus-5-5": [4, 20],
};

export function apiPagaPermitida() {
    return process.env.PERMITIR_API_PAGA === "1";
}

/** Para o script com uma mensagem clara se a API paga não foi liberada */
export function exigirApiPaga(oQue) {
    if (apiPagaPermitida()) return;
    const msg =
        `⛔ ${oQue} usa a API PAGA da Anthropic e está DESLIGADO por padrão (decisão do Erling: a API paga é só para o produto no ar).\n` +
        "   A pesquisa e a conferência de receitas são feitas nas sessões de trabalho com o Claude, gravando direto em data/conhecimento/receitas/.\n" +
        "   Para rodar mesmo assim (gasta dinheiro): PERMITIR_API_PAGA=1 e, se quiser outro modelo, COLHEITA_MODELO / JUIZ_MODELO.";
    const e = new Error(msg);
    e.apiPagaBloqueada = true;
    throw e;
}
