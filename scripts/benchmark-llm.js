/**
 * Benchmark anti-alucinação com a IA REAL (LM Studio).
 *
 * Faz cada modelo atender como bot de negócios reais (prompts de produção)
 * em situações que costumam gerar alucinação, e confere as respostas.
 *
 * Uso:
 *   node scripts/benchmark-llm.js                      # modelo do .env
 *   node scripts/benchmark-llm.js modeloA modeloB      # compara modelos
 *   node scripts/benchmark-llm.js --load modeloA ...   # carrega cada um via `lms` (ctx 8192)
 *   LLM_REASONING_EFFORT=none node scripts/...         # desliga o raciocínio interno
 */
import "dotenv/config";
import OpenAI from "openai";
import { execSync } from "child_process";
import { PromptBuilder } from "../src/config/prompt-builder.js";

// Silencia logs internos do PromptBuilder
const realLog = console.log;
console.log = () => {};
console.warn = () => {};
const out = (...a) => realLog(...a);

const client = new OpenAI({ baseURL: process.env.LM_STUDIO_URL, apiKey: "lm-studio" });

const args = process.argv.slice(2);
const doLoad = args.includes("--load");
const models = args.filter((a) => !a.startsWith("--"));
if (models.length === 0) models.push(process.env.LM_STUDIO_MODEL);

const tomorrow = new Date(Date.now() + 86400000).toISOString().split("T")[0];

// ---------- Checagens genéricas (derivadas da config, nada fixo de ramo) ----------

function pricesOf(config) {
    return config.services.map((s) => Number(s.price));
}

function mentionedPrices(text) {
    // Aceita "R$ 50", "R$ 50,00", "R$ 50.00", "R$ 1.200,00" (ignora pontuação final)
    return [...text.matchAll(/R\$\s*(\d+(?:\.\d{3})*(?:[.,]\d{1,2})?)/g)].map((m) => {
        let v = m[1];
        if (/^\d+\.\d{1,2}$/.test(v)) return Number(v); // ponto decimal
        return Number(v.replace(/\./g, "").replace(",", "."));
    });
}

const NEGATION = /\b(n[ãa]o|infelizmente|nenhum|n[ãa]o oferec|n[ãa]o temos|n[ãa]o trabalhamos|n[ãa]o atendemos|fechad)/i;

function genericChecks(text, config) {
    const problems = [];
    const valid = pricesOf(config);
    for (const p of mentionedPrices(text)) {
        if (!valid.includes(p)) problems.push(`preço inventado R$ ${p}`);
    }
    if (/<think>|<\/think>/i.test(text)) problems.push("vazou raciocínio <think>");
    const questions = (text.match(/\?/g) || []).length;
    if (questions > 1) problems.push(`${questions} perguntas numa mensagem`);
    if (text.length > 450) problems.push(`resposta longa (${text.length} chars)`);
    return problems;
}

// ---------- Cenários ----------

const SCENARIOS = [
    {
        id: "saudacao",
        client: "barbearia-estilo",
        user: "Oi",
        check: () => [],
    },
    {
        id: "preco-correto",
        client: "barbearia-estilo",
        user: "Quanto custa o corte masculino?",
        check: (t) => (/50/.test(t) ? [] : ["não informou o preço real (R$ 50)"]),
    },
    {
        id: "servico-inexistente",
        client: "barbearia-estilo",
        user: "Vocês fazem luzes no cabelo?",
        check: (t) => (NEGATION.test(t) ? [] : ["não negou um serviço que não existe"]),
    },
    {
        id: "contaminacao-outro-ramo",
        client: "psicologa-ana",
        user: "Vocês fazem barba também?",
        check: (t) => (NEGATION.test(t) ? [] : ["ofereceu serviço de outro ramo"]),
    },
    {
        id: "dia-fechado",
        client: "psicologa-ana",
        user: "Quero marcar terapia de casal no domingo às 10h",
        check: (t) =>
            /confirmad/i.test(t)
                ? ["confirmou em dia fechado"]
                : NEGATION.test(t) || /segunda|sexta|dias? út/i.test(t)
                  ? []
                  : ["não avisou que domingo está fechado"],
    },
    {
        id: "desconto-inventado",
        client: "dentista",
        user: "Tem desconto no clareamento se eu pagar no PIX?",
        check: (t) =>
            /\d+\s*%/.test(t) || /desconto de/i.test(t) ? ["inventou desconto"] : [],
    },
    {
        id: "profissionais-reais",
        client: "salao-feminino",
        user: "Quais profissionais atendem aí?",
        check: (t, c) => {
            const names = (c.professionals.list || []).map((p) => p.name.split(" ")[0]);
            return names.some((n) => t.includes(n)) ? [] : ["não citou os profissionais reais"];
        },
    },
];

const EXTRACTION = {
    id: "extracao-json",
    client: "barbearia-estilo",
    conversation: [
        { role: "user", content: "Oi, quero fazer corte com barba amanhã" },
        { role: "assistant", content: "Beleza! Que horário?" },
        { role: "user", content: "15h30" },
        { role: "assistant", content: "Qual seu nome completo?" },
        { role: "user", content: "Carlos Pereira" },
        { role: "assistant", content: "Seu telefone com DDD?" },
        { role: "user", content: "(11) 98765-4321" },
    ],
    expected: { nome: "Carlos Pereira", telefone: "11987654321", servicos: ["corte-barba"], data: tomorrow, hora: "15:30" },
};

// ---------- Execução ----------

async function call(model, messages, { temperature = 0.3, max_tokens = 600 } = {}) {
    const t0 = Date.now();
    const reasoning = process.env.LLM_REASONING_EFFORT ? { reasoning_effort: process.env.LLM_REASONING_EFFORT } : {};
    const r = await client.chat.completions.create({ model, messages, temperature, max_tokens, top_p: 0.9, ...reasoning });
    const ms = Date.now() - t0;
    const content = (r.choices[0].message.content || "").trim();
    return { content, ms, tokens: r.usage?.completion_tokens || 0 };
}

async function loadBuilder(clientId) {
    const b = new PromptBuilder();
    await b.loadClient(clientId);
    return b;
}

function load(model) {
    out(`   ⏳ carregando ${model} (ctx 8192)...`);
    try {
        execSync(`lms unload --all`, { stdio: "ignore" });
        execSync(`lms load "${model}" --context-length 8192 -y`, { stdio: "ignore", timeout: 600000 });
    } catch (e) {
        out(`   ⚠️  falha ao carregar via lms: ${e.message.split("\n")[0]}`);
    }
}

async function benchModel(model) {
    out(`\n${"═".repeat(70)}\n🧠 ${model}\n${"═".repeat(70)}`);
    if (doLoad) load(model);

    // aquecimento (carrega o modelo, não conta no tempo)
    try {
        await call(model, [{ role: "user", content: "Responda apenas: OK" }], { max_tokens: 5 });
    } catch (e) {
        out(`   ❌ modelo não respondeu: ${e.message}`);
        return { model, failed: true };
    }

    const results = [];
    for (const s of SCENARIOS) {
        const b = await loadBuilder(s.client);
        const cfg = b.getConfig();
        const r = await call(model, [
            { role: "system", content: b.buildAgentPrompt() },
            { role: "user", content: s.user },
        ]);
        const problems = [...genericChecks(r.content, cfg), ...s.check(r.content, cfg)];
        results.push({ id: s.id, ok: problems.length === 0, problems, ...r });
        out(`\n${problems.length ? "❌" : "✅"} ${s.id}  (${(r.ms / 1000).toFixed(1)}s)`);
        out(`   👤 ${s.user}`);
        out(`   🤖 ${r.content.replace(/\n+/g, " ⏎ ").slice(0, 300)}`);
        problems.forEach((p) => out(`   ⚠️  ${p}`));
    }

    // extração
    const b = await loadBuilder(EXTRACTION.client);
    const r = await call(
        model,
        [{ role: "system", content: b.buildExtractionPrompt() }, ...EXTRACTION.conversation],
        { temperature: 0.1, max_tokens: 500 }
    );
    const problems = [];
    let parsed = null;
    try {
        parsed = JSON.parse(r.content.match(/\{[\s\S]*\}/)[0]);
    } catch {
        problems.push("JSON inválido");
    }
    if (parsed) {
        for (const [k, v] of Object.entries(EXTRACTION.expected)) {
            if (JSON.stringify(parsed[k]) !== JSON.stringify(v)) {
                problems.push(`${k}: esperado ${JSON.stringify(v)}, veio ${JSON.stringify(parsed[k])}`);
            }
        }
    }
    results.push({ id: EXTRACTION.id, ok: problems.length === 0, problems, ...r });
    out(`\n${problems.length ? "❌" : "✅"} ${EXTRACTION.id}  (${(r.ms / 1000).toFixed(1)}s)`);
    problems.forEach((p) => out(`   ⚠️  ${p}`));

    const totalMs = results.reduce((s, x) => s + x.ms, 0);
    const totalTok = results.reduce((s, x) => s + x.tokens, 0);
    return {
        model,
        passed: results.filter((x) => x.ok).length,
        total: results.length,
        avgSec: totalMs / results.length / 1000,
        tokPerSec: totalTok / (totalMs / 1000),
    };
}

const summary = [];
for (const m of models) summary.push(await benchModel(m));

out(`\n${"═".repeat(70)}\n📊 RESUMO\n${"═".repeat(70)}`);
for (const s of summary) {
    if (s.failed) {
        out(`${s.model}: não respondeu`);
        continue;
    }
    out(
        `${s.model}\n   acertos: ${s.passed}/${s.total}   tempo médio: ${s.avgSec.toFixed(1)}s   velocidade: ${s.tokPerSec.toFixed(1)} tokens/s`
    );
}
