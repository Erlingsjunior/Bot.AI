import "./setup.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import os from "os";
import path from "path";
import fs from "fs/promises";
import {
    emptySheet, mergeSheet, nextStep, fieldPlan, buildSummary, sheetToClientConfig,
} from "../src/services/onboarding/sheet.js";
import { DaveEngine } from "../src/services/onboarding/dave.js";
import { buildQaScenarios } from "../src/services/bot-qa.js";
import { PromptBuilder } from "../src/config/prompt-builder.js";
import { ResponseValidator } from "../src/services/response-validator.js";
import { firstPaymentBRL, PLANS } from "../src/config/plans.js";
import { getClientId } from "../src/config/client-mapper.js";
import { createTempDb } from "./helpers.js";

/** Ficha completa de uma barbearia (como se o dono tivesse respondido tudo) */
function fullBarbearia() {
    return mergeSheet(emptySheet({ empresa: "Barbearia do Zé", whatsapp: "(11) 97777-6666", dificuldades: "demoro pra responder e perco cliente" }), {
        ramo: "barbearia",
        bot_nome: "Bruno",
        servicos: [
            { nome: "Corte masculino", preco: 50, duracao_min: 30 },
            { nome: "Barba", preco: 40, duracao_min: 20 },
        ],
        dias: [1, 2, 3, 4, 5, 6],
        abre: "09:00",
        fecha: "19:00",
        endereco: "Rua A, 10 - São Paulo",
        trabalha_sozinho: true,
        pagamentos: ["PIX", "Dinheiro"],
        exige_sinal: false,
        cancelamento: "Tolerância de 10 minutos",
        extras: { vendeProdutos: "Não vende", profissionalPorServico: "Só o Zé", atendeDomicilio: "Não", precisaAvaliacao: "Não" },
        tom: "descontraído",
        faq: [{ pergunta: "Tem estacionamento?", resposta: "Não, mas tem rua tranquila." }],
        dono_nome: "José da Silva",
        dono_email: "ze@exemplo.com",
        mensagens_dia: 40,
        aviso_telefone: "(11) 91111-2222",
    });
}

// ---------------------------------------------------------------- ficha

test("o site já traz empresa e WhatsApp: o Dave começa pelo ramo", () => {
    const s = emptySheet({ empresa: "Loja X", whatsapp: "11999998888" });
    assert.equal(nextStep(s).key, "ramo");
});

test("perguntas mudam com o ramo (pizzaria pergunta entrega; loja não pergunta sinal nem equipe)", () => {
    const pizza = fieldPlan(mergeSheet(emptySheet(), { ramo: "pizzaria" })).map((f) => f.key);
    assert.ok(pizza.includes("extra:fazEntrega"));
    assert.ok(pizza.includes("extra:tamanhos"));
    const loja = fieldPlan(mergeSheet(emptySheet(), { ramo: "loja de roupas" }));
    assert.ok(loja.find((f) => f.key === "sinal").done, "loja não pergunta sinal");
    assert.ok(!loja.some((f) => f.key === "profissionais"), "loja não pergunta equipe");
    const saude = fieldPlan(mergeSheet(emptySheet(), { ramo: "psicóloga" })).map((f) => f.key);
    assert.ok(saude.includes("extra:convenios"));
});

test("serviço sem preço/duração gera pergunta específica sobre ele", () => {
    const s = mergeSheet(emptySheet({ empresa: "X", whatsapp: "11999998888" }), {
        ramo: "barbearia", bot_nome: "B", servicos: [{ nome: "Corte", preco: 50 }],
    });
    const step = nextStep(s);
    assert.equal(step.key, "item:Corte");
    assert.match(step.goal, /quanto tempo leva/);
});

test("merge: mesma pergunta atualiza o item certo; números em texto viram número", () => {
    let s = mergeSheet(emptySheet(), { servicos: [{ nome: "Corte", preco: null }] });
    s = mergeSheet(s, { servicos: [{ nome: "corte", preco: "R$ 55,00", duracao_min: "30 min" }] });
    assert.equal(s.servicos.length, 1);
    assert.equal(s.servicos[0].preco, 55);
    assert.equal(s.servicos[0].duracao_min, 30);
});

test("'pular' marca o campo atual como respondido", () => {
    const base = mergeSheet(emptySheet({ empresa: "X", whatsapp: "11999998888" }), {});
    const s = mergeSheet(base, { pular: true }, "faq");
    assert.ok(s.skipped.faq);
});

test("contradições viram perguntas: horário invertido e assistente genérico", () => {
    const inv = mergeSheet(emptySheet({ empresa: "X", whatsapp: "11999998888" }), { abre: "18:00", fecha: "09:00" });
    assert.equal(nextStep(inv).key, "horario-invertido");
    const gen = mergeSheet(emptySheet({ empresa: "X", whatsapp: "11999998888" }), { ramo: "assistente geral para responder qualquer pergunta" });
    assert.equal(nextStep(gen).key, "generico");
});

test("ficha completa → resumo (montado pelo código, com os dados exatos)", () => {
    const s = fullBarbearia();
    assert.equal(nextStep(s).type, "resumo");
    const summary = buildSummary(s);
    assert.match(summary, /Corte masculino: R\$ 50,00 \(30 min\)/);
    assert.match(summary, /segunda, terça, quarta, quinta, sexta, sábado, das 09:00 às 19:00/);
});

test("ficha → config de bot que o sistema aceita (prompt + validador)", () => {
    const config = sheetToClientConfig(fullBarbearia());
    assert.equal(config.id, "barbearia-do-ze-11977776666");
    assert.equal(config.profile, "beleza");
    assert.equal(config.services[0].duration, 30);
    const b = new PromptBuilder();
    b.loadFromObject(config);
    const prompt = b.buildAgentPrompt();
    assert.match(prompt, /O dono quer resolver: "demoro pra responder e perco cliente"/);
    assert.match(prompt, /Tem estacionamento\?/);
    assert.ok(new ResponseValidator(config).check("O corte custa R$ 50,00.").ok);
});

test("teste interno gera cenários a partir da própria config", () => {
    const ids = buildQaScenarios(sheetToClientConfig(fullBarbearia())).map((s) => s.id);
    assert.deepEqual(ids, ["saudacao", "preco", "item-inexistente", "dia-fechado", "fora-do-escopo"]);
});

test("primeiro PIX é proporcional: R$ 120 × 23/30 = R$ 92,00", () => {
    assert.equal(firstPaymentBRL(PLANS.essencial), 92);
});

// ---------------------------------------------------------------- motor completo

/** IA falsa: devolve extrações programadas e responde como um bot bem-comportado */
class DaveFakeLLM {
    constructor(extractions = []) {
        this.extractions = [...extractions];
        this.speech = [];
    }
    async extract() {
        return this.extractions.shift() || {};
    }
    async chat(messages) {
        const system = messages[0].content;
        const user = messages[messages.length - 1].content || "";
        if (system.includes("Você é o Dave")) {
            const reply = this.speech.shift() || "Ótimo! Próxima pergunta?";
            return { content: reply };
        }
        // bot gerado (teste interno / test-drive)
        if (/quanto custa/i.test(user)) return { content: "O Corte masculino custa R$ 50,00." };
        if (/paraquedismo/i.test(user)) return { content: "Infelizmente não oferecemos esse serviço." };
        if (/poema/i.test(user)) return { content: "[FORA_DO_ESCOPO] Posso ajudar só com assuntos de Barbearia do Zé." };
        if (/agendar/i.test(user)) return { content: "Infelizmente não atendemos nesse dia. Que outro dia prefere?" };
        return { content: "Oi! Aqui é o Bruno 😊 Como posso ajudar?" };
    }
}

async function engineWith(extractions) {
    const db = await createTempDb();
    const llm = new DaveFakeLLM(extractions);
    const clientsDir = await fs.mkdtemp(path.join(os.tmpdir(), "botai-clients-"));
    return { db, llm, clientsDir, dave: new DaveEngine({ db, llm, clientsDir }) };
}

test("fluxo completo: conversa → resumo → aprovação → teste interno → test-drive → ativo", async () => {
    const all = fullBarbearia();
    const { empresa, whatsapp, dificuldades, skipped, ...rest } = all;
    const { dave, db, clientsDir } = await engineWith([rest, { confirmou_resumo: true }]);

    const start = await dave.start({ channel: "site", site: { empresa, whatsapp, dificuldades } });
    assert.equal(start.session.stage, "coletando");

    const r1 = await dave.message(start.session.id, "(respondeu tudo de uma vez)");
    assert.equal(r1.session.stage, "resumo");
    assert.match(r1.reply, /Resumo do seu assistente/);

    const r2 = await dave.message(start.session.id, "tá tudo certo, pode criar");
    assert.equal(r2.session.stage, "test-drive");
    assert.equal(r2.session.qa.passed, r2.session.qa.total);

    const td = await dave.testdrive(start.session.id, "quanto custa o corte?");
    assert.match(td.reply, /R\$ 50,00/);

    const r3 = await dave.message(start.session.id, "aprovado, ficou ótimo!");
    assert.equal(r3.session.stage, "ativo");
    assert.match(r3.reply, /7 dias grátis/);
    assert.match(r3.reply, /R\$ 92,00/);

    const file = JSON.parse(await fs.readFile(path.join(clientsDir, "barbearia-do-ze-11977776666.json"), "utf8"));
    assert.equal(file.ai.name, "Bruno");
    assert.equal(db.isTrialActive("barbearia-do-ze-11977776666"), true);
    assert.equal(getClientId("11977776666"), "barbearia-do-ze-11977776666", "número já roteia para o bot novo");
});

test("no resumo, uma correção volta para a ficha e gera um resumo novo", async () => {
    const all = fullBarbearia();
    const { empresa, whatsapp, skipped, ...rest } = all;
    const { dave } = await engineWith([rest, { servicos: [{ nome: "Corte masculino", preco: 55 }], confirmou_resumo: false }]);
    const { session } = await dave.start({ site: { empresa, whatsapp } });
    await dave.message(session.id, "tudo");
    const r = await dave.message(session.id, "o corte é 55, não 50");
    assert.equal(r.session.stage, "resumo");
    assert.match(r.reply, /Corte masculino: R\$ 55,00/);
});

test("planilha enviada pelo site entra na ficha (e erros voltam para o dono)", async () => {
    const { dave } = await engineWith([{ ramo: "pet shop", bot_nome: "Rex" }]);
    const { session } = await dave.start({ site: { empresa: "Pet Feliz", whatsapp: "11955554444" } });
    await dave.message(session.id, "pet shop, o bot vai se chamar Rex");

    const bad = await dave.catalog(session.id, "produtos", "produto;preco\nRação;a combinar\n");
    assert.equal(bad.report.ok, false);
    assert.match(bad.reply, /Linha 2/);

    const good = await dave.catalog(session.id, "produtos", "produto;descricao;categoria;preco\nRação 15kg;Cães adultos;Rações;189,90\nColeira;Nylon M;Acessórios;34,90\n");
    assert.ok(good.report.ok);
    assert.equal(dave.get(session.id).sheet.produtos.length, 2);
    assert.notEqual(dave.get(session.id).step.key, "itens", "já tem catálogo, segue para a próxima pergunta");
});

test("se a IA escrever fora do padrão (2 perguntas, preço), o Dave usa a pergunta pronta", async () => {
    const { dave, llm } = await engineWith([{ ramo: "barbearia" }]);
    const { session } = await dave.start({ site: { empresa: "X", whatsapp: "11999998888" } });
    llm.speech.push("Qual o nome do bot? E quanto custa o corte, uns R$ 30?");
    const r = await dave.message(session.id, "barbearia");
    assert.match(r.reply, /Que nome você quer dar ao seu assistente virtual\?/);
});

test("teste interno reprovado: o dono não recebe um bot ruim", async () => {
    const all = fullBarbearia();
    const { empresa, whatsapp, skipped, ...rest } = all;
    const { dave, llm } = await engineWith([rest, { confirmou_resumo: true }]);
    llm.chat = async (messages) =>
        messages[0].content.includes("Você é o Dave") ? { content: "Ok?" } : { content: "Fazemos sim! Custa R$ 999,00." };
    const { session } = await dave.start({ site: { empresa, whatsapp } });
    await dave.message(session.id, "tudo");
    const r = await dave.message(session.id, "pode criar");
    assert.equal(r.session.stage, "revisao");
    assert.ok(r.session.qa.passed < r.session.qa.total);
});

test("'eu e o Léo': o dono entra na equipe pelo nome, nunca como 'Eu'", () => {
    let s = mergeSheet(emptySheet(), { profissionais: [{ nome: "Eu" }, { nome: "Léo" }] });
    assert.equal(buildSummary({ ...fullBarbearia(), profissionais: s.profissionais }).includes("Equipe: José, Léo"), true);
    s = mergeSheet(s, { dono_nome: "Maria Souza" });
    const cfg = sheetToClientConfig({ ...fullBarbearia(), profissionais: s.profissionais, dono_nome: "Maria Souza" });
    assert.deepEqual(cfg.professionals.list.map((p) => p.name), ["Maria", "Léo"]);
});
