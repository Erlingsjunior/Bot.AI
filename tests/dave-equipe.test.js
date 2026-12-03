import "./setup.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import os from "os";
import path from "path";
import fs from "fs/promises";
import { emptySheet, mergeSheet, nextStep, buildSummary, sheetToClientConfig } from "../src/services/onboarding/sheet.js";
import { DaveEngine } from "../src/services/onboarding/dave.js";
import { PromptBuilder } from "../src/config/prompt-builder.js";
import { createTempDb } from "./helpers.js";

/**
 * Conversa real da "Manicure unha de ouro" (03/12/2026): o dono disse que tinha
 * várias atendentes e o Dave seguiu sem pedir os nomes; no resumo e no teste
 * ele não aceitava mudança ("você não sabe o nome das minhas atendentes",
 * "eu não gostei") e repetia o resumo para sempre.
 */

function manicure(extra = {}) {
    return mergeSheet(emptySheet({ empresa: "Manicure unha de ouro", whatsapp: "11999998888" }), {
        ramo: "manicure",
        bot_nome: "Melissa",
        servicos: [
            { nome: "Unha da mão", preco: 80, duracao_min: 60 },
            { nome: "Unha dos pés", preco: 100, duracao_min: 60 },
        ],
        dias: [1, 2, 3, 4, 5, 6],
        abre: "09:00",
        fecha: "19:00",
        endereco: "Rua B, 20",
        pagamentos: ["PIX"],
        exige_sinal: false,
        cancelamento: "Avisar 2h antes",
        tom: "carinhoso",
        dono_nome: "Ana Souza",
        dono_email: "ana@exemplo.com",
        mensagens_dia: 50,
        aviso_telefone: "11911112222",
        extras: { vendeProdutos: "Não", atendeDomicilio: "Não", precisaAvaliacao: "Não" },
        faq: [{ pergunta: "Tem estacionamento?", resposta: "Não." }],
        ...extra,
    });
}

test("'tenho várias' sem nomes: o Dave pede os nomes antes de seguir", () => {
    const s = manicure({ trabalha_sozinho: false });
    const step = nextStep(s);
    assert.equal(step.key, "profissionais");
    assert.match(step.fallback, /nomes/);
});

test("com 2+ atendentes: pergunta quem faz o quê e quem escolhe a profissional", () => {
    let s = manicure({ trabalha_sozinho: false, profissionais: [{ nome: "Graziele" }, { nome: "Paula" }] });
    let step = nextStep(s);
    assert.equal(step.key, "equipe_servicos");
    assert.ok(step.sugestoes.includes("Todos fazem tudo"));
    s = mergeSheet(s, { todas_fazem_tudo: true });
    step = nextStep(s);
    assert.equal(step.key, "escolha_profissional");
    assert.ok(step.sugestoes.includes("Eu decido quem atende"));
    s = mergeSheet(s, { escolha_profissional: "dono" });
    assert.equal(nextStep(s).type, "resumo");
    assert.match(buildSummary(s), /você decide quem atende/);
});

test("quem faz só alguns serviços vai para o bot, e o bot respeita o jeito de marcar", () => {
    const s = manicure({
        trabalha_sozinho: false,
        profissionais: [{ nome: "Graziele", faz: ["unha da mão"] }, { nome: "Paula" }],
        escolha_profissional: "livre",
    });
    assert.match(buildSummary(s), /Graziele \(só Unha da mão\)/);
    const cfg = sheetToClientConfig(s);
    assert.equal(cfg.professionals.mode, "livre");
    assert.equal(cfg.professionals.list[0].services.length, 1);
    assert.equal(cfg.professionals.list[1].services, undefined, "sem lista = faz tudo");
    const b = new PromptBuilder();
    b.loadFromObject(cfg);
    const prompt = b.buildProfessionalsSection();
    assert.match(prompt, /Graziele — faz só: Unha da mão/);
    assert.match(prompt, /NÃO pergunte com quem/);
});

test("'tira a Paula' remove do resumo", () => {
    let s = manicure({ trabalha_sozinho: false, profissionais: [{ nome: "Graziele" }, { nome: "Paula" }] });
    s = mergeSheet(s, { remover: ["paula"] });
    assert.deepEqual(s.profissionais.map((p) => p.nome), ["Graziele"]);
});

test("pedido de comportamento vira instrução do bot", () => {
    const s = mergeSheet(manicure({ trabalha_sozinho: true }), { instrucoes: "Nunca ofereça desconto" });
    assert.match(buildSummary(s), /Nunca ofereça desconto/);
    const b = new PromptBuilder();
    b.loadFromObject(sheetToClientConfig(s));
    assert.match(b.buildAgentPrompt(new Date()), /Nunca ofereça desconto/);
});

// ---------------------------------------------------------------- motor

class FakeLLM {
    constructor(extractions) {
        this.extractions = [...extractions];
    }
    async extract() {
        return this.extractions.shift() || {};
    }
    async chat(messages) {
        if (messages[0].content.includes("Você é o Dave")) return { content: "Ótimo! Próxima pergunta?" };
        const user = messages[messages.length - 1].content || "";
        if (/quanto custa/i.test(user)) return { content: "A Unha da mão custa R$ 80,00." };
        if (/paraquedismo/i.test(user)) return { content: "Infelizmente não oferecemos esse serviço." };
        if (/poema/i.test(user)) return { content: "[FORA_DO_ESCOPO] Posso ajudar só com assuntos da Manicure." };
        if (/agendar/i.test(user)) return { content: "Infelizmente não atendemos nesse dia. Que outro dia prefere?" };
        return { content: "Oi! Aqui é a Melissa 😊 Como posso ajudar?" };
    }
}

async function engine(extractions) {
    const db = await createTempDb();
    const clientsDir = await fs.mkdtemp(path.join(os.tmpdir(), "botai-clients-"));
    return new DaveEngine({ db, llm: new FakeLLM(extractions), clientsDir });
}

function semSite(sheet) {
    const { empresa, whatsapp, skipped, palpites, notas, ...rest } = sheet;
    return { site: { empresa, whatsapp }, rest };
}

test("no resumo: 'você não sabe o nome das minhas atendentes' reabre a equipe", async () => {
    const { site, rest } = semSite(manicure({ trabalha_sozinho: true }));
    const dave = await engine([rest, { mudar: "profissionais", confirmou_resumo: false }]);
    const { session } = await dave.start({ site });
    const r1 = await dave.message(session.id, "tudo");
    assert.equal(r1.session.stage, "resumo");
    const r2 = await dave.message(session.id, "você não sabe o nome das minhas atendentes");
    assert.equal(r2.session.stage, "coletando");
    assert.equal(dave.get(session.id).step.key, "profissionais");
});

test("no resumo: 'quero mudar uma coisa' pergunta o quê (não repete o resumo)", async () => {
    const { site, rest } = semSite(manicure({ trabalha_sozinho: true }));
    const dave = await engine([rest, { mudar: "itens", confirmou_resumo: false }]); // a IA chutou um campo
    const { session } = await dave.start({ site });
    await dave.message(session.id, "tudo");
    const r = await dave.message(session.id, "quero mudar uma coisa");
    assert.doesNotMatch(r.reply, /Resumo do seu assistente/);
    assert.match(r.reply, /O que você quer mudar/);
    assert.ok(r.session.sugestoes?.length || dave.get(session.id).sugestoes?.length);
});

test("no teste: 'eu não gostei' pergunta o que mudar; a correção gera resumo novo e recria o bot", async () => {
    const { site, rest } = semSite(manicure({ trabalha_sozinho: true }));
    const dave = await engine([
        rest,
        { confirmou_resumo: true },
        { confirmou_resumo: false },
        { instrucoes: "Sempre pergunte o nome da cliente primeiro" },
        { confirmou_resumo: true },
    ]);
    const { session } = await dave.start({ site });
    await dave.message(session.id, "tudo");
    const r1 = await dave.message(session.id, "pode criar");
    assert.equal(r1.session.stage, "test-drive");
    const r2 = await dave.message(session.id, "eu não gostei");
    assert.match(r2.reply, /O que você quer mudar/);
    const r3 = await dave.message(session.id, "quero que ela pergunte o nome da cliente primeiro");
    assert.equal(r3.session.stage, "resumo");
    assert.match(r3.reply, /atualizei/);
    assert.match(r3.reply, /Sempre pergunte o nome da cliente/);
    const r4 = await dave.message(session.id, "agora sim");
    assert.equal(r4.session.stage, "test-drive");
    assert.deepEqual(dave.get(session.id).config.ai.instructions, ["Sempre pergunte o nome da cliente primeiro"]);
});

test("no resumo: atalho 'Horário' depois de 'o que quer mudar?' reabre o horário", async () => {
    const { site, rest } = semSite(manicure({ trabalha_sozinho: true }));
    const dave = await engine([rest, { confirmou_resumo: false }, {}]);
    const { session } = await dave.start({ site });
    await dave.message(session.id, "tudo");
    await dave.message(session.id, "quero mudar uma coisa");
    const r = await dave.message(session.id, "Horário");
    assert.equal(r.session.stage, "coletando");
    assert.equal(dave.get(session.id).step.key, "horario");
    assert.match(r.reply, /Como fica o horário\?|horário/i);
});

test("'sábado fecha às 14h' vira exceção: a semana continua até 19h", async () => {
    const { horasDaData, limitesDaSemana } = await import("../src/config/horario.js");
    let s = manicure({ trabalha_sozinho: true });
    s = mergeSheet(s, { horario_excecoes: [{ dias: [6], fecha: "14:00" }], fecha: "14:00" }, null);
    assert.equal(s.fecha, "19:00", "o resto da semana não muda");
    assert.deepEqual(s.horario_excecoes[6], { abre: "09:00", fecha: "14:00" });
    assert.match(buildSummary(s), /segunda, terça, quarta, quinta, sexta, das 09:00 às 19:00; sábado, das 09:00 às 14:00/);
    const cfg = sheetToClientConfig(s);
    assert.deepEqual(cfg.schedule.byDay, { 6: { start: "09:00", end: "14:00" } });
    assert.deepEqual(horasDaData(cfg.schedule, "2026-12-05"), { start: "09:00", end: "14:00" }, "05/12/2026 é sábado");
    assert.deepEqual(horasDaData(cfg.schedule, "2026-12-04"), { start: "09:00", end: "19:00" });
    assert.deepEqual(limitesDaSemana(cfg.schedule), { start: "09:00", end: "19:00" });
    const b = new PromptBuilder();
    b.loadFromObject(cfg);
    assert.match(b.buildAgentPrompt(new Date()), /sábado: das 09:00 às 14:00/);
});

test("'seg a sex até 19h, só sábado 14h' corrige a semana e cria a exceção", () => {
    let s = manicure({ trabalha_sozinho: true, fecha: "14:00" });
    s = mergeSheet(s, { fecha: "19:00", horario_excecoes: [{ dias: [6], fecha: "14:00" }] }, null);
    assert.equal(s.fecha, "19:00");
    assert.equal(s.horario_excecoes[6].fecha, "14:00");
});
