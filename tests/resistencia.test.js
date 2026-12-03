import "./setup.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { LLMQueue, QueueFullError, fitToContext, estimateTokens, isContextError } from "../src/services/llm-queue.js";
import { parseDecision } from "../src/services/decision.js";
import { MessageController } from "../src/controllers/message.js";
import { PromptBuilder } from "../src/config/prompt-builder.js";
import { createTempDb, FakeLLM, FakeWhatsApp } from "./helpers.js";

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- fila

test("fila: nunca passa do limite de chamadas simultâneas e atende todas", async () => {
    const q = new LLMQueue({ maxConcurrent: 2, maxWaitMs: 5000, maxQueue: 100 });
    let agora = 0;
    let pico = 0;
    const tarefas = Array.from({ length: 20 }, (_, i) =>
        q.run(async () => {
            agora++;
            pico = Math.max(pico, agora);
            await espera(5);
            agora--;
            return i;
        })
    );
    const resultados = await Promise.all(tarefas);
    assert.equal(pico, 2);
    assert.deepEqual(resultados, Array.from({ length: 20 }, (_, i) => i));
    assert.equal(q.snapshot().atendidas, 20);
});

test("fila: atende em ordem de chegada", async () => {
    const q = new LLMQueue({ maxConcurrent: 1, maxWaitMs: 5000, maxQueue: 100 });
    const ordem = [];
    await Promise.all([1, 2, 3, 4].map((n) => q.run(async () => { await espera(2); ordem.push(n); })));
    assert.deepEqual(ordem, [1, 2, 3, 4]);
});

test("fila: espera longa demais vira erro de fila (mensagem educada), não trava", async () => {
    const q = new LLMQueue({ maxConcurrent: 1, maxWaitMs: 30, maxQueue: 100 });
    const lenta = q.run(() => espera(150));
    await assert.rejects(() => q.run(async () => "x"), QueueFullError);
    await lenta;
    assert.equal(await q.run(async () => "ok"), "ok", "fila volta ao normal");
});

test("fila: erro numa chamada libera a vaga para a próxima", async () => {
    const q = new LLMQueue({ maxConcurrent: 1, maxWaitMs: 5000, maxQueue: 10 });
    const falha = q.run(async () => { throw new Error("boom"); });
    const depois = q.run(async () => "ok");
    await assert.rejects(falha);
    assert.equal(await depois, "ok");
});

// ---------------------------------------------------------------- memória

test("proteção de memória: corta o histórico antigo, mantém prompt e pergunta atual", () => {
    const sistema = { role: "system", content: "x".repeat(3200 * 3) }; // ~3.000 tokens
    const historico = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i} ` + "y".repeat(800) }));
    const atual = { role: "user", content: "pergunta atual" };
    const { messages, trimmed } = fitToContext([sistema, ...historico, atual], 300, 8192);
    assert.ok(trimmed > 0);
    assert.equal(messages[0], sistema);
    assert.equal(messages[messages.length - 1], atual);
    const total = messages.reduce((s, m) => s + estimateTokens(m.content) + 4, 0);
    assert.ok(total + 300 <= 8192, `cabe no contexto (${total})`);
});

test("reconhece erro de contexto estourado do LM Studio", () => {
    assert.ok(isContextError(new Error("Context size has been exceeded.")));
    assert.ok(!isContextError(new Error("ECONNREFUSED")));
});

// ---------------------------------------------------------------- encaminhamento
// ---------------------------------------------------------------- decisão da IA + encaminhamento

const MARINA = {
    id: "site",
    web: { enabled: true },
    business: { name: "Empresa", type: "consultoria", phone: "1", address: "Online" },
    ai: { name: "Marina", personality: "ok", greeting: "Oi!" },
    schedule: { hours: { start: "09:00", end: "18:00" }, days: [1, 2, 3, 4, 5] },
    services: [{ id: "s", name: "Conversa", price: 0, duration: 30 }],
    payments: { methods: ["PIX"] },
    routes: [
        {
            id: "dave",
            quando: "a pessoa quer ter um chatbot ou pede para falar com o Dave",
            link: "tisunami.com/botai#criar",
            reply: "Quem cria é o Dave: tisunami.com/botai#criar",
            action: { type: "link", href: "/botai#criar", label: "Falar com o Dave" },
        },
    ],
};

async function marinaController(chatReplies) {
    const db = await createTempDb();
    const llm = new FakeLLM({ chatReplies });
    const controller = new MessageController({ db, llm, whatsapp: new FakeWhatsApp() });
    await controller.init();
    const b = new PromptBuilder();
    b.loadFromObject(MARINA);
    controller.promptBuilders.site = b;
    return { db, llm, controller };
}

test("decisão: lê JSON limpo, com cerca de código e com texto em volta", () => {
    const base = { acao: "responder", destino: null, resposta: "Oi!" };
    assert.deepEqual(parseDecision(JSON.stringify(base)), { ...base, formato: "json", sugestoes: [], reacao: null, expressao: null });
    assert.equal(parseDecision("```json\n" + JSON.stringify(base) + "\n```").resposta, "Oi!");
    assert.equal(parseDecision("Claro: " + JSON.stringify(base) + " ok").resposta, "Oi!");
    assert.equal(parseDecision('{"acao":"responder","resposta":"tem { chave } e \\"aspas\\""}').resposta, 'tem { chave } e "aspas"');
});

test("decisão: JSON cortado no meio ainda aproveita a resposta", () => {
    const d = parseDecision('{"acao": "responder", "destino": null, "resposta": "Fazemos sim! O BotAí cria\nseu cha');
    assert.equal(d.acao, "responder");
    assert.equal(d.formato, "json-cortado");
    assert.match(d.resposta, /^Fazemos sim! O BotAí cria\nseu cha/);
});

test("decisão: texto puro e marcadores antigos continuam valendo", () => {
    assert.equal(parseDecision("Oi, tudo bem?").acao, "responder");
    assert.equal(parseDecision("[ATENDIMENTO_HUMANO]").acao, "chamar_humano");
    const fora = parseDecision("[FORA_DO_ESCOPO] Posso ajudar só com assuntos da Empresa.");
    assert.equal(fora.acao, "fora_do_escopo");
    assert.equal(fora.resposta, "Posso ajudar só com assuntos da Empresa.");
});

test("decisão: destino inventado pela IA vira resposta normal; ação desconhecida também", () => {
    const inventado = parseDecision('{"acao":"encaminhar","destino":"financeiro","resposta":"Vou te mandar"}', MARINA);
    assert.equal(inventado.acao, "responder");
    assert.equal(inventado.destino, null);
    assert.equal(parseDecision('{"acao":"dançar","resposta":"x"}', MARINA).acao, "responder");
    assert.equal(parseDecision('{"acao":"encaminhar:dave","resposta":"x"}', MARINA).destino, "dave");
    assert.equal(parseDecision('{"acao":"Chamar humano","resposta":""}', MARINA).acao, "chamar_humano");
});

test("encaminhamento: a IA decide, o código garante o link e o botão no site", async () => {
    const { db, controller } = await marinaController([
        JSON.stringify({ acao: "encaminhar", destino: "dave", resposta: "Você quer um atendente no seu zap? O Dave monta pra você!" }),
    ]);
    const got = [];
    await controller.processMessage("web-abcdef123", "consigo uma atendente virtual no meu zap?", "site", {
        send: async (_p, m, meta) => got.push({ m, meta }),
    });
    assert.match(got[0].m, /atendente no seu zap/);
    assert.match(got[0].m, /tisunami\.com\/botai#criar/, "link acrescentado pelo código");
    assert.equal(got[0].meta.action.href, "/botai#criar");
    assert.equal(db.getConversation("site", "web-abcdef123").length, 2, "fica no histórico");
});

test("encaminhamento: a IA recebe a lista de destinos e o histórico em JSON", async () => {
    const { llm, controller } = await marinaController([
        JSON.stringify({ acao: "responder", destino: null, resposta: "Fazemos sim!" }),
        JSON.stringify({ acao: "responder", destino: null, resposta: "Custa pouco." }),
    ]);
    const send = async () => {};
    await controller.processMessage("web-abcdef124", "vocês fazem chatbot?", "site", { send });
    await controller.processMessage("web-abcdef124", "e quanto custa?", "site", { send });
    const [system, ...history] = llm.calls[1];
    assert.match(system.content, /destino "dave": a pessoa quer ter um chatbot/);
    const bot = history.find((m) => m.role === "assistant");
    assert.deepEqual(JSON.parse(bot.content), { acao: "responder", destino: null, resposta: "Fazemos sim!" });
});

test("decisão: chamar_humano em JSON cria o card", async () => {
    const { db, controller } = await marinaController([JSON.stringify({ acao: "chamar_humano", destino: null, resposta: "" })]);
    const got = [];
    await controller.processMessage("web-abcdef125", "isso não resolve meu problema, cansei", "site", { send: async (_p, m) => got.push(m) });
    assert.match(got[0], /chamei alguém da equipe/);
    assert.equal((db.data.cards || []).length, 1);
});
