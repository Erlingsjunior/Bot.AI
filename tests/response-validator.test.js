import "./setup.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ResponseValidator, parsePrices, parseTimes } from "../src/services/response-validator.js";

const CONFIG = {
    business: { name: "Negócio Teste", type: "teste" },
    schedule: { hours: { start: "09:00", end: "18:00" }, days: [1, 2, 3, 4, 5] },
    services: [
        { id: "a", name: "Serviço A", price: 50, duration: 45 },
        { id: "b", name: "Serviço B", price: 40, duration: 30 },
        { id: "c", name: "Serviço C", price: 69.9, duration: 30 },
    ],
    professionals: { enabled: false },
};
const v = new ResponseValidator(CONFIG);
const blocked = (text) => v.check(text).problems.filter((p) => p.severity === "bloqueio").map((p) => p.type);

test("lê preços em vários formatos", () => {
    assert.deepEqual(parsePrices("R$ 50, R$ 50,00, R$ 50.00. e R$ 1.200,00 ou R$69,90"), [50, 50, 50, 1200, 69.9]);
});

test("lê horários em vários formatos", () => {
    assert.deepEqual(parseTimes("às 14h, 9:30, 14h30min e 8horas").map((t) => t.minutes), [840, 570, 870]);
});

test("preço da lista passa; preço inventado bloqueia", () => {
    assert.deepEqual(blocked("O Serviço A custa R$ 50,00."), []);
    assert.deepEqual(blocked("O Serviço C custa R$ 69,90."), []);
    assert.deepEqual(blocked("O Serviço A custa R$ 55,00."), ["preco-inventado"]);
});

test("soma de serviços (total) é aceita", () => {
    assert.deepEqual(blocked("A + B dá R$ 90,00 no total."), []);
});

test("desconto não configurado bloqueia; negar desconto passa", () => {
    assert.deepEqual(blocked("Pagando no PIX você tem 10% de desconto!"), ["desconto-inventado"]);
    assert.deepEqual(blocked("Não temos desconto no momento."), []);
});

test("horário fora do funcionamento bloqueia; recusa e duração passam", () => {
    assert.deepEqual(blocked("Tenho horário às 20h, pode ser?"), ["horario-fora"]);
    assert.deepEqual(blocked("Tenho horário às 14h30, pode ser?"), []);
    assert.deepEqual(blocked("Infelizmente não atendemos às 20h."), []);
    assert.deepEqual(blocked("O Serviço A dura 1h30."), []);
});

test("perguntar profissional sem haver profissionais bloqueia", () => {
    assert.deepEqual(blocked("Prefere algum profissional específico?"), ["profissional-inventado"]);
});

test("resposta vazia bloqueia", () => {
    assert.deepEqual(blocked("   "), ["vazia"]);
});

test("remove <think> e marca fora do escopo", () => {
    const r = v.check("<think>pensando...</think>[FORA_DO_ESCOPO] Posso ajudar só com assuntos de Negócio Teste.");
    assert.equal(r.outOfScope, true);
    assert.equal(r.text, "Posso ajudar só com assuntos de Negócio Teste.");
    assert.ok(r.ok);
});

test("várias perguntas é só aviso (não bloqueia)", () => {
    const r = v.check("Que dia? E que horário?");
    assert.ok(r.ok);
    assert.ok(r.problems.some((p) => p.type === "varias-perguntas"));
});
