import "./setup.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import os from "os";
import path from "path";
import fs from "fs/promises";
import { emptySheet, mergeSheet, nextStep, guessBranch } from "../src/services/onboarding/sheet.js";
import { DaveEngine, cleanAck, questionOk, pricesKnown } from "../src/services/onboarding/dave.js";
import { createTempDb } from "./helpers.js";

/**
 * O Dave tem que PRESTAR ATENÇÃO (conversa real da "Barbearia do Mala", 02/12/2026):
 * não perguntar o ramo quando o nome já diz, não perguntar "atende sozinho?"
 * para quem disse que tem 5 barbeiros, não jogar fora o que o dono falou.
 */

test("ramo deduzido do nome vira confirmação, não pergunta do zero", () => {
    assert.equal(guessBranch("Barbearia do Mala"), "barbearia");
    assert.equal(guessBranch("Café do Ponto"), null);
    const s = emptySheet({ empresa: "Barbearia do Mala", whatsapp: "11999998888" });
    s.palpites.ramo = "barbearia";
    const step = nextStep(s);
    assert.equal(step.key, "ramo");
    assert.match(step.fallback, /Barbearia do Mala: é barbearia mesmo, certo\?/);
    assert.deepEqual(step.palpite, { campo: "ramo", valor: "barbearia" });
});

test("quem disse que tem 5 profissionais não ouve 'você atende sozinho?'", () => {
    let s = mergeSheet(emptySheet({ empresa: "B", whatsapp: "11999998888" }), {
        ramo: "barbearia", bot_nome: "M", servicos: [{ nome: "Corte", preco: 80, duracao_min: 60 }],
        dias: [0, 2, 3, 4, 5, 6], abre: "10:00", fecha: "20:00", endereco: "Rua A, 1",
    });
    s.palpites.equipe = 5;
    const step = nextStep(s);
    assert.equal(step.key, "profissionais");
    assert.doesNotMatch(step.fallback, /sozinh/i);
    assert.match(step.fallback, /5 profissionais/);
});

test("pergunta de serviço sem 'qual quanto tempo leva' e pedindo os outros juntos", () => {
    const s = mergeSheet(emptySheet({ empresa: "B", whatsapp: "11999998888" }), {
        ramo: "barbearia", bot_nome: "M", servicos: [{ nome: "Corte", preco: 80 }, { nome: "Barba", preco: 80 }],
    });
    const step = nextStep(s);
    assert.equal(step.fallback, "Quanto tempo leva cada um: Corte, Barba?");
    assert.match(step.goal, /Barba/);
});

test("a memória guarda trechos importantes sem repetir", () => {
    let s = mergeSheet(emptySheet(), { notas: ["Cada barbeiro tem a própria agenda"] });
    s = mergeSheet(s, { notas: ["cada barbeiro tem a propria agenda", "Vende cera e gel"] });
    assert.deepEqual(s.notas, ["Cada barbeiro tem a própria agenda", "Vende cera e gel"]);
});

test("confirmação sem eco da pergunta (o 'Pode mandar com o preço...' colado)", () => {
    const q = "Quais serviços você oferece? Pode mandar com o preço e a duração de cada um.";
    assert.equal(cleanAck("Anotado: assistente Malaman ✅ Pode mandar com o preço e a duração de cada um.", [q]), "Anotado: assistente Malaman ✅");
    assert.equal(
        cleanAck("Anotado: terça a domingo, das 10h às 20h ✅ (Se for online ou a domicílio, me avise.)", ["Qual o endereço? (Se for online ou a domicílio, me avise.)"]),
        "Anotado: terça a domingo, das 10h às 20h ✅"
    );
});

test("pergunta da IA só vale se for UMA, sobre o assunto, sem preço inventado", () => {
    const step = { topic: /equipe|profission|nome|barbeir/i };
    assert.ok(questionOk("Você comentou que são 5 barbeiros: quais os nomes deles?", step));
    assert.ok(!questionOk("Quais os nomes? E o horário?", step), "duas perguntas");
    assert.ok(!questionOk("Qual o endereço da barbearia?", step), "fora do assunto");
    assert.ok(!questionOk("Os barbeiros cobram R$ 50?", step), "preço inventado");
    assert.ok(!questionOk("Quais os nomes?", {}), "sem assunto conhecido, usa a pergunta pronta");
});

test("o 'Anotado' pode citar preço só se ele existe na ficha", () => {
    const sheet = { servicos: [{ preco: 80 }], produtos: [{ preco: 39.9 }] };
    assert.ok(pricesKnown("Anotado: corte R$ 80 e cera R$ 39,90 ✅", sheet));
    assert.ok(!pricesKnown("Anotado: corte R$ 70 ✅", sheet));
});

// ---------------------------------------------------------------- motor

class FakeLLM {
    constructor() {
        this.extractions = [];
        this.site = null;
        this.speech = [];
    }
    async extract() {
        return this.extractions.shift() || {};
    }
    async chat(messages) {
        const system = messages[0].content;
        if (system.includes("formulário")) return { content: JSON.stringify(this.site || {}) };
        if (system.includes("Você é o Dave")) return { content: this.speech.shift() || "{}" };
        return { content: "ok" };
    }
}

async function engine() {
    const db = await createTempDb();
    const llm = new FakeLLM();
    const clientsDir = await fs.mkdtemp(path.join(os.tmpdir(), "botai-clients-"));
    return { llm, dave: new DaveEngine({ db, llm, clientsDir }) };
}

test("o que o dono escreveu no site vira palpite e memória (e o 'sim' confirma o ramo)", async () => {
    const { dave, llm } = await engine();
    llm.site = { equipe_tamanho: 5, produtos: ["cera", "gel"], notas: ["Tem 5 barbeiros e vende produtos"] };
    const { session, reply } = await dave.start({
        site: { empresa: "Barbearia do Mala", whatsapp: "11999998888", dificuldades: "tenho 5 barbeiros e vendo cera e gel" },
    });
    const sheet = dave.get(session.id).sheet;
    assert.equal(sheet.palpites.ramo, "barbearia");
    assert.equal(sheet.palpites.equipe, 5);
    assert.deepEqual(sheet.palpites.produtos, ["cera", "gel"]);
    assert.ok(sheet.notas.includes("Tem 5 barbeiros e vende produtos"));
    assert.match(reply, /é barbearia mesmo, certo\?/);

    llm.extractions.push({ confirmou: true });
    await dave.message(session.id, "óbvio que é barbearia");
    assert.equal(dave.get(session.id).sheet.ramo, "barbearia");
    assert.equal(dave.get(session.id).step.key, "bot_nome");
});

test("a IA escreve a pergunta com o que já sabe; se sair do assunto, vale a pronta", async () => {
    const { dave, llm } = await engine();
    const { session } = await dave.start({ site: { empresa: "Studio Y", whatsapp: "11999998888" } });

    llm.extractions.push({ ramo: "salão de beleza" });
    llm.speech.push(JSON.stringify({ confirmacao: "Anotado: salão de beleza ✅", pergunta: "E o seu assistente, que nome ele vai ter?" }));
    let r = await dave.message(session.id, "salão de beleza");
    assert.equal(r.reply, "Anotado: salão de beleza ✅\n\nE o seu assistente, que nome ele vai ter?");

    llm.extractions.push({ bot_nome: "Lia" });
    llm.speech.push(JSON.stringify({ confirmacao: "Anotado: Lia ✅", pergunta: "Qual o endereço do salão?" }));
    r = await dave.message(session.id, "Lia");
    assert.match(r.reply, /Quais serviços você oferece\?/, "pergunta fora do assunto: usa a pronta");
});

test("produto citado ('cera', 'gel') nunca vira serviço com 'quanto tempo leva?'", async () => {
    const { separaProdutos } = await import("../src/services/onboarding/dave.js");
    const sheet = emptySheet();
    sheet.palpites.produtos = ["cera para barba", "gel"];
    const patch = separaProdutos({ servicos: [{ nome: "Cera", preco: 30 }, { nome: "Gel", preco: 25 }, { nome: "Corte", preco: 80 }] }, sheet);
    assert.deepEqual(patch.servicos.map((s) => s.nome), ["Corte"]);
    assert.deepEqual(patch.produtos.map((p) => [p.nome, p.preco]), [["Cera", 30], ["Gel", 25]]);
});

test("vários serviços sem duração: uma pergunta só para todos", () => {
    const s = mergeSheet(emptySheet({ empresa: "B", whatsapp: "11999998888" }), {
        ramo: "barbearia", bot_nome: "M", servicos: [{ nome: "Corte", preco: 80 }, { nome: "Barba", preco: 80 }],
    });
    assert.equal(nextStep(s).fallback, "Quanto tempo leva cada um: Corte, Barba?");
});
