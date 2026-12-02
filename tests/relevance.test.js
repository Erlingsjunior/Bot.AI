import "./setup.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { keywords, selectRelevant, rotate } from "../src/services/relevance.js";
import { PromptBuilder } from "../src/config/prompt-builder.js";

const FAQ = [
    { pergunta: "O que a empresa faz?", resposta: "Visão geral." },
    { pergunta: "Vocês fazem chatbot?", resposta: "Sim, chatbots." },
    { pergunta: "Vocês fazem aplicativo?", resposta: "Sim, apps mobile." },
    { pergunta: "Quanto custa um projeto?", resposta: "Depende do escopo." },
    { pergunta: "O que é o KARMIKA?", resposta: "Um jogo." },
    { pergunta: "Vocês fazem jogos?", resposta: "Sim, games no navegador." },
    { pergunta: "Atendem empresas grandes?", resposta: "Sim." },
    { pergunta: "Usam IA no código?", resposta: "Sim, com revisão." },
];
const textOf = (f) => `${f.pergunta} ${f.resposta}`;

test("palavras-chave ignoram acento, plural e palavras vazias", () => {
    assert.deepEqual(keywords("Vocês fazem CHATBOTS?"), ["chatbot"]);
});

test("escolhe os itens ligados à pergunta, na ordem original", () => {
    const sel = selectRelevant(FAQ, textOf, "voces fazem chatbot", { limit: 4 });
    assert.ok(sel.some((f) => f.pergunta === "Vocês fazem chatbot?"));
    assert.ok(sel.length <= 4);
    assert.ok(!sel.some((f) => f.pergunta === "O que é o KARMIKA?"));
});

test("'always' mantém os primeiros (visão geral) em toda pergunta", () => {
    const sel = selectRelevant(FAQ, textOf, "o que é o karmika", { limit: 3, always: 1 });
    assert.equal(sel[0].pergunta, "O que a empresa faz?");
    assert.ok(sel.some((f) => f.pergunta === "O que é o KARMIKA?"));
});

test("mensagem sem palavra em comum ('oi') recebe uma amostra pequena", () => {
    const sel = selectRelevant(FAQ, textOf, "oi", { limit: 6 });
    assert.equal(sel.length, 3);
});

test("listas pequenas vão inteiras (negócios simples não mudam)", () => {
    assert.equal(selectRelevant(FAQ.slice(0, 3), textOf, "qualquer coisa", { limit: 6 }).length, 3);
});

test("frases da casa entram em rodízio, sempre a mesma quantidade", () => {
    const frases = ["a", "b", "c", "d", "e", "f", "g", "h"];
    assert.equal(rotate(frases, "pergunta 1", 3).length, 3);
    assert.notDeepEqual(rotate(frases, "pergunta 1", 3), rotate(frases, "outra pergunta qualquer", 3));
});

test("prompt com muito conhecimento leva só o relevante, e a parte fixa vem antes", () => {
    const knowledge = Array.from({ length: 20 }, (_, i) => `Bloco ${i}: assunto${i} detalhado`);
    knowledge[12] = "Chatbots: SIM, fazemos chatbot sob medida.";
    const b = new PromptBuilder();
    b.loadFromObject({
        business: { name: "Empresa X", type: "consultoria", phone: "1", address: "Online" },
        ai: { name: "Ana", personality: "ok", greeting: "Oi", knowledge, faq: FAQ },
        schedule: { hours: { start: "09:00", end: "18:00" }, days: [1, 2, 3, 4, 5] },
        services: [{ id: "s", name: "Conversa", price: 0, duration: 30 }],
        payments: { methods: ["PIX"] },
    });
    const p = b.buildAgentPrompt(new Date(), { query: "vocês fazem chatbot?" });
    assert.match(p, /Chatbots: SIM/);
    assert.match(p, /Bloco 0/, "visão geral sempre vai");
    assert.doesNotMatch(p, /Bloco 7:/);
    assert.ok(p.indexOf("# DADOS DO NEGÓCIO") < p.indexOf("## O QUE O NEGÓCIO FAZ E SABE"), "parte fixa primeiro");
});
