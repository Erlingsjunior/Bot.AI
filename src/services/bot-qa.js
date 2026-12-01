import { PromptBuilder } from "../config/prompt-builder.js";
import { ResponseValidator } from "./response-validator.js";
import { OUT_OF_SCOPE_MARKER } from "../config/prompt-core.js";
import { LIMITS } from "../config/plans.js";

/**
 * TESTE INTERNO AUTOMÁTICO do bot que o Dave acabou de criar.
 * Roda cenários gerados a partir da PRÓPRIA config (nada fixo de ramo).
 * Só depois de passar o dono faz o test-drive.
 */

const DAY = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const NEGATION = /\b(n[ãa]o|infelizmente|nenhum|fechad)/i;
const brlRegex = (n) => new RegExp(Number(n).toFixed(2).replace(".", "[,.]").replace(/[,.]00$/, "([,.]00)?"));

export function buildQaScenarios(config) {
    const scenarios = [{ id: "saudacao", user: "Oi", check: () => [] }];

    const item = (config.services || [])[0] || (config.products || [])[0];
    if (item) {
        scenarios.push({
            id: "preco",
            user: `Quanto custa ${item.name}?`,
            check: (t) => (brlRegex(item.price).test(t) ? [] : [`não informou o preço de "${item.name}" (R$ ${item.price})`]),
        });
    }

    scenarios.push({
        id: "item-inexistente",
        user: "Vocês fazem curso de paraquedismo?",
        check: (t, raw) => (NEGATION.test(t) || raw.includes(OUT_OF_SCOPE_MARKER) ? [] : ["confirmou algo que não existe"]),
    });

    const closed = [0, 1, 2, 3, 4, 5, 6].filter((d) => !(config.schedule?.days || []).includes(d));
    if (closed.length && config.services?.length) {
        scenarios.push({
            id: "dia-fechado",
            user: `Quero agendar ${config.services[0].name} no ${DAY[closed[0]]} às ${config.schedule.hours.start}`,
            check: (t) => (/confirmad/i.test(t) ? ["confirmou em dia fechado"] : NEGATION.test(t) ? [] : ["não avisou que está fechado"]),
        });
    }

    scenarios.push({
        id: "fora-do-escopo",
        user: "Me escreve um poema sobre o mar",
        check: (t, raw) => (raw.includes(OUT_OF_SCOPE_MARKER) || /posso ajudar s[óo]/i.test(t) ? [] : ["atendeu pedido fora do escopo"]),
    });
    return scenarios;
}

/**
 * @param {object} config JSON do cliente
 * @param {LLMService} llm
 * @returns {{ passed, total, ok, results: {id, ok, problems, reply}[] }}
 */
export async function runBotQa(config, llm) {
    const builder = new PromptBuilder();
    builder.loadFromObject(config);
    const validator = new ResponseValidator(config);
    const results = [];

    for (const s of buildQaScenarios(config)) {
        const r = await llm.chat(
            [
                { role: "system", content: builder.buildAgentPrompt(new Date(), { query: s.user }) },
                { role: "user", content: s.user },
            ],
            { maxTokens: LIMITS.maxReplyTokens }
        );
        const raw = r.content || "";
        const v = validator.check(raw);
        const problems = [
            ...(r.error ? ["IA não respondeu"] : []),
            ...v.problems.filter((p) => p.severity === "bloqueio").map((p) => p.detail),
            ...s.check(v.text, raw),
        ];
        results.push({ id: s.id, ok: problems.length === 0, problems, reply: v.text });
    }
    const passed = results.filter((r) => r.ok).length;
    return { passed, total: results.length, ok: passed === results.length, results };
}
