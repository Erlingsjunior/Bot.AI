import test from "node:test";
import assert from "node:assert/strict";
import { parseDecision, limpaSugestoes, limpaReacao } from "../src/services/decision.js";

test("a IA devolve respostas prontas e reação junto com a resposta", () => {
    const d = parseDecision(JSON.stringify({
        acao: "responder", destino: null,
        resposta: "O BotAí cria seu chatbot em minutos.",
        sugestoes: ["Quero criar o meu agora", "Quero marcar uma conversa", "Quanto custa?"],
        reacao: "👍",
    }));
    assert.deepEqual(d.sugestoes, ["Quero criar o meu agora", "Quero marcar uma conversa", "Quanto custa?"]);
    assert.equal(d.reacao, "👍");
});

test("respostas prontas: no máximo 3, curtas, sem repetir e sem preço inventado", () => {
    assert.deepEqual(limpaSugestoes(["Sim", "sim", "R$ 50 está bom", "x".repeat(60), "Amanhã", "Segunda", "Outro dia"]), ["Sim", "Amanhã", "Segunda"]);
    assert.deepEqual(limpaSugestoes("não é lista"), []);
    assert.deepEqual(limpaSugestoes([null, "", "<script>"]), []);
});

test("reação: só emojis da lista; o resto vira nenhuma", () => {
    assert.equal(limpaReacao("🙏"), "🙏");
    assert.equal(limpaReacao("❤"), "❤️"); // sem o seletor de variação também vale
    assert.equal(limpaReacao("💀"), null);
    assert.equal(limpaReacao("obrigado"), null);
    assert.equal(limpaReacao(null), null);
});

test("opções dentro da frase: até 3, sem preço; o resto vira texto comum", async () => {
    const { parseDecision, semMarcas, opcoesNoTexto } = await import("../src/services/decision.js");
    const d = parseDecision(JSON.stringify({
        acao: "responder",
        resposta: "Posso te levar ao [[Dave]], [[marcar uma conversa]], [[ver os planos]] ou [[falar com alguém]]. [[R$ 149]]",
        sugestoes: ["Dave", "Quanto custa?"],
    }));
    assert.deepEqual(opcoesNoTexto(d.resposta), ["Dave", "marcar uma conversa", "ver os planos"]);
    assert.match(d.resposta, /ou falar com alguém\. R\$ 149$/);
    assert.deepEqual(d.sugestoes, []); // já há opções na frase: sem botões embaixo
    assert.equal(semMarcas("Quer [[marcar uma conversa]]?"), "Quer marcar uma conversa?");
});
