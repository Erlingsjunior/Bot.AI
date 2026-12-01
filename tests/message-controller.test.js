import { test } from "node:test";
import assert from "node:assert/strict";
import { MessageController } from "../src/controllers/message.js";
import { createTempDb, FakeLLM, FakeWhatsApp, nextWeekday } from "./helpers.js";

const CLIENT = "barbearia-estilo"; // config real em src/config/clients
const DATE = nextWeekday();

function booking(overrides = {}) {
    return {
        nome: "João Silva",
        telefone: "11988887777",
        servicos: ["corte-masc"],
        data: DATE,
        hora: "14:00",
        status: "completo",
        ...overrides,
    };
}

async function setup({ chatReplies, extractions } = {}) {
    const db = await createTempDb();
    const llm = new FakeLLM({ chatReplies, extractions });
    const whatsapp = new FakeWhatsApp();
    const controller = new MessageController({ db, llm, whatsapp });
    await controller.init();
    return { db, llm, whatsapp, controller };
}

/** Coloca 2 mensagens no histórico para que a próxima dispare a extração */
async function seedConversation(db, phone) {
    await db.saveConversation(CLIENT, phone, [
        { role: "user", content: "Quero um corte" },
        { role: "assistant", content: "Que dia prefere?" },
    ]);
}

test("agendamento completo é salvo e o cliente recebe a confirmação real", async () => {
    const { db, whatsapp, controller } = await setup({
        chatReplies: ["✅ Confirmado!"],
        extractions: [booking()],
    });
    await seedConversation(db, "11988887777");

    await controller.processMessage("11988887777", "11988887777", CLIENT);

    const appts = db.getAppointments({ clientId: CLIENT });
    assert.equal(appts.length, 1);
    assert.equal(appts[0].duracao, 45, "duração vem do serviço, não fixa em 60");
    assert.match(whatsapp.last().message, /AGENDAMENTO CONFIRMADO/);
    assert.equal(whatsapp.sent.length, 1, "uma única mensagem, sem duplicar");
});

test("mesma conversa extraída de novo NÃO agenda duas vezes", async () => {
    const { db, controller } = await setup({
        chatReplies: ["✅ Confirmado!", "Por nada! 😊"],
        extractions: [booking(), booking()],
    });
    await seedConversation(db, "11988887777");

    await controller.processMessage("11988887777", "11988887777", CLIENT);
    await db.saveConversation(CLIENT, "11988887777", [
        ...db.getConversation(CLIENT, "11988887777").slice(0, 3),
    ]);
    await controller.processMessage("11988887777", "Obrigado", CLIENT);

    assert.equal(db.getAppointments({ clientId: CLIENT }).length, 1);
});

test("horário ocupado: não agenda, oferece alternativas e NÃO diz 'confirmado'", async () => {
    const { db, whatsapp, controller } = await setup({
        chatReplies: ["✅ Confirmado! Te vejo lá!"],
        extractions: [booking({ nome: "Maria", telefone: "11977776666" })],
    });
    await db.saveAppointment({
        clientId: CLIENT, telefone: "11900000000", nome: "Outro",
        servicos: ["corte-masc"], data: DATE, hora: "14:00", duracao: 45,
    });
    await seedConversation(db, "11977776666");

    await controller.processMessage("11977776666", "11977776666", CLIENT);

    assert.equal(db.getAppointments({ clientId: CLIENT }).length, 1, "não pode agendar em cima");
    const reply = whatsapp.last().message;
    assert.match(reply, /ocupado/);
    assert.doesNotMatch(reply, /confirmado/i);

    // a resposta salva no histórico é a mesma que o cliente recebeu
    const conv = db.getConversation(CLIENT, "11977776666");
    assert.equal(conv[conv.length - 1].content, reply);
});

test("serviço inventado pela IA NÃO vira agendamento (anti-alucinação)", async () => {
    const { db, controller } = await setup({
        extractions: [booking({ servicos: ["massagem-relaxante"] })],
    });
    await seedConversation(db, "11988887777");

    await controller.processMessage("11988887777", "11988887777", CLIENT);

    assert.equal(db.getAppointments({ clientId: CLIENT }).length, 0);
});

test("serviço citado pelo nome é aceito", async () => {
    const { db, controller } = await setup({
        extractions: [booking({ servicos: ["corte + barba"] })],
    });
    await seedConversation(db, "11988887777");

    await controller.processMessage("11988887777", "11988887777", CLIENT);

    const [appt] = db.getAppointments({ clientId: CLIENT });
    assert.deepEqual(appt.servicos, ["corte-barba"]);
    assert.equal(appt.duracao, 60);
});

test("dois negócios processados ao mesmo tempo não misturam prompts", async () => {
    const { llm, controller } = await setup();

    await Promise.all([
        controller.processMessage("11911111111", "oi", "barbearia-estilo"),
        controller.processMessage("11922222222", "oi", "psicologa-ana"),
    ]);

    const prompts = llm.calls.map((m) => m[0].content);
    const barb = prompts.find((p) => /assistente virtual de Barbearia Estilo/.test(p));
    const psi = prompts.find((p) => !/assistente virtual de Barbearia Estilo/.test(p));
    assert.ok(barb && psi, "cada negócio deve receber o próprio prompt");
    // Os serviços da barbearia não podem aparecer na lista da psicóloga
    const psiServices = psi.split("# SERVIÇOS DISPONÍVEIS")[1].split("# FORMAS DE PAGAMENTO")[0];
    assert.doesNotMatch(psiServices, /Corte Masculino|Barba/);
});

test("trial expirado bloqueia o bot sem chamar a IA", async () => {
    const { db, llm, whatsapp, controller } = await setup();
    const clientId = "exemplo-trial"; // config fictícia com trial.enabled
    await db.startTrial(clientId, "5500000000001");
    db.data.trials[0].expiresAt = new Date(Date.now() - 1000).toISOString();

    await controller.processMessage("11955554444", "oi", clientId);

    assert.equal(llm.calls.length, 0);
    assert.match(whatsapp.last().message, /expirou/);
});
