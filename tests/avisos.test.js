import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { asTranscript } from "../src/services/llm.js";
import { avisaAgendamento, telefoneDeAvisos } from "../src/services/avisos.js";
import { montarDia, textoDoResumo, lerDiario } from "../src/services/resumo-do-dia.js";

test("extração: conversa que termina no bot vira documento (o Claude não continua a fala)", () => {
    const msgs = asTranscript([
        { role: "system", content: "extraia" },
        { role: "user", content: "Sim!" },
        { role: "assistant", content: "Combinado, Laura!" },
    ]);
    assert.equal(msgs.at(-1).role, "user");
    assert.match(msgs.at(-1).content, /CLIENTE: Sim!\nATENDENTE: Combinado, Laura!/);
    assert.equal(msgs[0].role, "system");
});

test("telefone de avisos vem do .env antes do JSON", () => {
    process.env.AVISOS_TELEFONE_LOJA_X = "5511900000000";
    assert.equal(telefoneDeAvisos("loja-x", { handoff: { phone: "1" } }), "5511900000000");
    delete process.env.AVISOS_TELEFONE_LOJA_X;
    assert.equal(telefoneDeAvisos("loja-x", { handoff: { phone: "1" } }), "1");
    assert.equal(telefoneDeAvisos("loja-x", {}), null);
});

test("agendamento avisa o dono no WhatsApp e no diário do monitor", async () => {
    const arquivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aviso-")), "diario.jsonl");
    const enviados = [];
    const whatsapp = { send: async (tel, txt) => (enviados.push([tel, txt]), { success: true }) };
    const r = await avisaAgendamento({
        clientId: "tisunami", businessName: "T.I.Sunami", notifyPhone: "5511900000000", whatsapp, arquivo,
        agendamento: { nome: "Laura", telefone: "11930662669", servicos: "Diagnóstico", dataTexto: "Quinta, 3 de dezembro", hora: "11:00" },
    });
    assert.equal(r.enviado, true);
    assert.equal(enviados[0][0], "5511900000000");
    assert.match(enviados[0][1], /NOVO AGENDAMENTO[\s\S]*Laura[\s\S]*11:00/);
    const linha = JSON.parse(fs.readFileSync(arquivo, "utf8").trim());
    assert.equal(linha.tipo, "agendamento");
});

test("resumo do dia: conversas, contatos deixados e reuniões marcadas", async () => {
    const arquivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "resumo-")), "diario.jsonl");
    const linhas = [
        { quando: "2026-12-02T22:46:00Z", bot: "tisunami", sessao: "aaa", pergunta: "quero um app", respostas: ["ok"] },
        { quando: "2026-12-02T22:48:00Z", bot: "tisunami", sessao: "aaa", pergunta: "11930662669 e laura@ex.com", respostas: ["anotado"] },
        { quando: "2026-12-02T23:00:00Z", bot: "outro", sessao: "bbb", pergunta: "oi", respostas: ["oi"] },
        { quando: "2026-12-03T05:00:00Z", bot: "tisunami", sessao: "ccc", pergunta: "dia seguinte", respostas: [] },
    ];
    fs.writeFileSync(arquivo, linhas.map((l) => JSON.stringify(l)).join("\n") + "\n");
    const dia = montarDia({
        dia: "2026-12-02",
        clientId: "tisunami",
        linhas: lerDiario("2026-12-02", arquivo),
        agendamentos: [{ clientId: "tisunami", nome: "Laura", telefone: "11930662669", data: "2026-12-03", hora: "11:00", createdAt: "2026-12-02T22:49:00Z" }],
    });
    assert.equal(dia.conversas.length, 1); // só a do negócio, só do dia (horário de Brasília)
    const texto = await textoDoResumo({ ...dia, nomeNegocio: "T.I.Sunami", llm: null });
    assert.match(texto, /1 conversa/);
    assert.match(texto, /laura@ex\.com/);
    assert.match(texto, /11930662669/);
    assert.match(texto, /Laura · 11930662669 · 03\/12\/2026 às 11:00/);
});
