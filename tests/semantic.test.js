import "./setup.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { SemanticIndex, cosine } from "../src/services/semantic.js";
import { PromptBuilder } from "../src/config/prompt-builder.js";

// Embedding falso: 1 dimensão por "tema", para testar a lógica sem LM Studio
const TEMAS = [/chat|bot|zap|whats|atend/i, /app|aplicativo|celular/i, /jogo|game|karmika/i];
const fakeEmbed = async (texts) => texts.map((t) => TEMAS.map((re) => (re.test(t) ? 1 : 0.01)));

test("cosseno: iguais = 1, ortogonais = 0", () => {
    assert.equal(cosine([1, 0], [2, 0]), 1);
    assert.equal(cosine([1, 0], [0, 1]), 0);
});

test("seleciona pelo sentido, mantém os fixos e a ordem da config", async () => {
    const idx = new SemanticIndex({ embed: fakeEmbed });
    const items = ["Visão geral", "Fazemos apps", "KARMIKA é nosso jogo", "Chatbots: SIM", "Design", "Prazo"];
    assert.equal(await idx.select(items, (i) => i, "zap", { limit: 2, always: 1 }), null, "1ª vez: prepara em segundo plano e usa palavras");
    await idx.warm(items);
    const out = await idx.select(items, (i) => i, "consigo uma atendente no zap?", { limit: 2, always: 1 });
    assert.deepEqual(out, ["Visão geral", "Chatbots: SIM"]);
});

test("documentos são vetorizados uma vez só (cache)", async () => {
    let calls = 0;
    const idx = new SemanticIndex({ embed: async (t) => ((calls += t.length), fakeEmbed(t)) });
    const items = ["a app", "b jogo", "c bot"];
    await Promise.all([idx.warm(items), idx.warm(items)]);
    await idx.select(items, (i) => i, "bot", { limit: 1 });
    await idx.select(items, (i) => i, "jogo", { limit: 1 });
    assert.equal(calls, 3 + 1 + 1, "3 documentos + 2 perguntas");
});

test("embeddings fora do ar: devolve null e o builder usa a busca por palavras", async () => {
    const idx = new SemanticIndex({ embed: async () => { throw new Error("ECONNREFUSED"); } });
    idx.cache.set("a", [1]).set("b", [1]).set("c", [1]);
    assert.equal(await idx.select(["a", "b", "c"], (i) => i, "x", { limit: 1 }), null);
    assert.equal(idx.available, false, "não insiste a cada mensagem");

    const b = new PromptBuilder();
    b.loadFromObject({
        business: { name: "N", type: "consultoria", phone: "1", address: "x" },
        ai: { name: "M", personality: "p", greeting: "Oi", knowledge: Array.from({ length: 10 }, (_, i) => `item ${i} chatbot${i}`) },
        schedule: { hours: { start: "09:00", end: "18:00" }, days: [1] },
        services: [{ id: "s", name: "S", price: 0, duration: 30 }],
        payments: { methods: ["PIX"] },
    });
    const selected = await b.selectSemantic("chatbot3", idx);
    assert.equal(selected.knowledge, undefined, "sem embeddings, o conhecimento fica para a busca por palavras");
    assert.match(b.buildAgentPrompt(new Date(), { query: "chatbot3", selected }), /item 3 chatbot3/);
});
