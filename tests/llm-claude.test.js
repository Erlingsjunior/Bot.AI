import { test } from "node:test";
import assert from "node:assert/strict";
import { toClaudeMessages } from "../src/services/llm-claude.js";

test("system vira prompt de sistema e papéis repetidos são juntados", () => {
    const r = toClaudeMessages([
        { role: "system", content: "regras" },
        { role: "system", content: "base" },
        { role: "assistant", content: "Olá!" },
        { role: "user", content: "oi" },
        { role: "user", content: "tudo bem?" },
    ]);
    assert.equal(r.system, "regras\n\nbase");
    assert.equal(r.messages[0].role, "user"); // conversa começa pelo usuário
    assert.equal(r.messages[1].role, "assistant");
    assert.equal(r.messages[2].content, "oi\n\ntudo bem?");
    assert.equal(r.messages.at(-1).role, "user");
});

test("última fala do assistente ganha um turno do usuário", () => {
    const r = toClaudeMessages([{ role: "user", content: "a" }, { role: "assistant", content: "b" }]);
    assert.equal(r.messages.at(-1).role, "user");
});
