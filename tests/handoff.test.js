import "./setup.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { isHumanRequest, formatCard, HandoffService } from "../src/services/handoff.js";
import { recommendPlan } from "../src/config/plans.js";
import { MessageController } from "../src/controllers/message.js";
import { PromptBuilder } from "../src/config/prompt-builder.js";
import { DaveEngine } from "../src/services/onboarding/dave.js";
import { createTempDb, FakeLLM, FakeWhatsApp } from "./helpers.js";

test("reconhece pedidos de atendimento humano", () => {
    const yes = [
        "quero falar com alguém",
        "posso falar com um atendente?",
        "me passa pro dono",
        "me transfere para um atendente por favor",
        "tem alguém aí?",
        "quero conversar com uma pessoa",
        "não quero falar com robô",
        "falar com o responsável",
    ];
    for (const t of yes) assert.ok(isHumanRequest(t), t);
    const no = ["quero agendar um corte", "qual o preço?", "vocês atendem sábado?", "obrigado!", "falar sobre o horário de amanhã"];
    for (const t of no) assert.ok(!isHumanRequest(t), t);
});

test("plano recomendado pela complexidade e volume", () => {
    assert.equal(recommendPlan({ items: 10, professionals: 1, messagesPerDay: 30 }), "bot");
    assert.equal(recommendPlan({ items: 50, professionals: 1, messagesPerDay: 30 }), "agenda");
    assert.equal(recommendPlan({ items: 10, professionals: 3, messagesPerDay: 30 }), "agenda");
    assert.equal(recommendPlan({ items: 10, professionals: 5, messagesPerDay: 30 }), "suite");
    assert.equal(recommendPlan({ items: 10, professionals: 1, messagesPerDay: 300 }), "suite_ia");
    assert.equal(recommendPlan({ items: 10, professionals: 15, messagesPerDay: 30 }), "suite_ia");
    assert.equal(recommendPlan({ items: 10, professionals: 25, messagesPerDay: 30 }), "premium");
    assert.equal(recommendPlan({ items: 1000, professionals: 1, messagesPerDay: 30 }), "premium");
});

// ---------------------------------------------------------------- bots dos clientes

const CONFIG = {
    id: "loja-teste",
    business: { name: "Loja Teste", type: "loja", phone: "5511900000000", address: "Rua 1" },
    ai: { name: "Lia", personality: "simpática", greeting: "Oi!" },
    schedule: { hours: { start: "09:00", end: "18:00" }, days: [1, 2, 3, 4, 5] },
    services: [{ id: "s", name: "Serviço", price: 50, duration: 30 }],
    payments: { methods: ["PIX"] },
    handoff: { phone: "11988887777" },
};

async function setupBot(llmOpts) {
    const db = await createTempDb();
    const llm = new FakeLLM(llmOpts);
    const whatsapp = new FakeWhatsApp();
    const controller = new MessageController({ db, llm, whatsapp });
    await controller.init();
    const b = new PromptBuilder();
    b.loadFromObject(CONFIG);
    controller.promptBuilders[CONFIG.id] = b;
    return { db, llm, whatsapp, controller };
}

test("pedido de humano: card ao responsável, resposta educada e bot em silêncio", async () => {
    const { db, llm, whatsapp, controller } = await setupBot();
    await db.saveConversation(CONFIG.id, "11955554444", [
        { role: "user", content: "quanto custa o serviço?" },
        { role: "assistant", content: "Custa R$ 50,00. Quer agendar?" },
    ]);
    await controller.processMessage("11955554444", "quero falar com um atendente", CONFIG.id);

    const card = db.data.cards[0];
    assert.equal(card.kind, "atendimento");
    assert.equal(card.contact.phone, "11955554444");
    assert.equal(card.notified, true);

    const toOwner = whatsapp.sent.find((m) => m.phone === "11988887777");
    assert.match(toOwner.message, /PEDIDO DE ATENDIMENTO HUMANO/);
    assert.match(toOwner.message, /quanto custa o serviço/);
    const toClient = whatsapp.sent.find((m) => m.phone === "11955554444");
    assert.match(toClient.message, /Já chamei alguém da equipe de Loja Teste/);

    const calls = llm.calls.length;
    const sent = whatsapp.sent.length;
    await controller.processMessage("11955554444", "oi? alguém?", CONFIG.id);
    assert.equal(llm.calls.length, calls, "bot não chama a IA enquanto o humano atende");
    assert.equal(whatsapp.sent.length, sent, "bot não responde enquanto o humano atende");
});

test("a IA também pode pedir humano (casos que o filtro não pega)", async () => {
    const { db, whatsapp, controller } = await setupBot({ chatReplies: ["[ATENDIMENTO_HUMANO]"] });
    await controller.processMessage("11966665555", "isso é um absurdo, ninguém me responde direito", CONFIG.id);
    assert.equal(db.data.cards.length, 1);
    assert.ok(!whatsapp.sent.some((m) => m.message.includes("[ATENDIMENTO_HUMANO]")), "marcador nunca vai ao cliente");
});

test("card formatado tem tudo que o atendente precisa", () => {
    const text = formatCard({
        id: "abc123", createdAt: new Date().toISOString(), kind: "atendimento", businessName: "Loja",
        contact: { phone: "11955554444", name: "Ana" }, stage: "agendamento", reason: "pediu humano",
        data: { agendamentos: ["2030-01-07 10:00 · s · confirmado"] }, lastMessages: [{ role: "user", content: "oi" }],
        summary: "Quer remarcar.",
    });
    for (const part of ["Ana", "11955554444", "Parou em: agendamento", "Quer remarcar.", "2030-01-07 10:00", "Card abc123"]) {
        assert.ok(text.includes(part), part);
    }
});

test("card sem telefone de aviso fica guardado (para o painel)", async () => {
    const db = await createTempDb();
    const h = new HandoffService({ db, whatsapp: new FakeWhatsApp() });
    const card = await h.createCard({ kind: "atendimento", clientId: "x", businessName: "X", contact: { phone: "1" }, stage: "-", data: {}, history: [] });
    assert.equal(card.notified, false);
    assert.equal(h.open().length, 1);
    await h.close(card.id);
    assert.equal(h.open().length, 0);
});

// ---------------------------------------------------------------- Dave

class DaveLLM {
    constructor(extractions) {
        this.extractions = [...extractions];
    }
    async extract() {
        return this.extractions.shift() || {};
    }
    async chat() {
        return { content: "Ótimo! Próxima pergunta?" };
    }
}

async function daveWith(extractions) {
    const db = await createTempDb();
    const whatsapp = new FakeWhatsApp();
    const dave = new DaveEngine({ db, llm: new DaveLLM(extractions), whatsapp, adminPhone: "11900001111", clientsDir: "unused" });
    return { db, whatsapp, dave };
}

test("Dave: 'quero falar com alguém' gera card para a equipe do BotAí", async () => {
    const { db, whatsapp, dave } = await daveWith([{ ramo: "barbearia" }]);
    const { session } = await dave.start({ site: { empresa: "Barbearia X", whatsapp: "11977776666" } });
    await dave.message(session.id, "barbearia");
    const r = await dave.message(session.id, "prefiro falar com uma pessoa");
    assert.match(r.reply, /Já avisei nossa equipe/);
    assert.equal(db.data.cards[0].kind, "atendimento");
    assert.ok(whatsapp.sent.some((m) => m.phone === "11900001111" && /Barbearia X/.test(m.message)));
});

test("Dave: volume alto → oferece Premium, gera lead e NÃO recua", async () => {
    const { db, whatsapp, dave } = await daveWith([{ ramo: "loja de roupas", mensagens_dia: 2000 }]);
    const { session } = await dave.start({ site: { empresa: "Mega Store", whatsapp: "11977776666" } });
    const r = await dave.message(session.id, "loja de roupas, recebo umas 2000 mensagens por dia");
    assert.match(r.reply, /plano \*Premium\*/);
    assert.match(r.reply, /sigo montando a versão automática/);
    const lead = db.data.cards.find((c) => c.kind === "lead-premium");
    assert.match(lead.reason, /2000 mensagens por dia/);
    assert.ok(whatsapp.sent.some((m) => /LEAD PREMIUM/.test(m.message)));
    assert.equal(r.session.stage, "coletando", "continua o cadastro automático");
});

test("Dave: pedido de integração com sistema também vira lead Premium (uma vez só)", async () => {
    const { db, dave } = await daveWith([{ ramo: "clínica" }, {}]);
    const { session } = await dave.start({ site: { empresa: "Clínica Y", whatsapp: "11977776666", dificuldades: "preciso integrar com meu ERP" } });
    await dave.message(session.id, "clínica");
    await dave.message(session.id, "outra coisa");
    assert.equal(db.data.cards.filter((c) => c.kind === "lead-premium").length, 1);
});

test("Dave: planilha maior que o limite vira oferta Premium (não erro seco)", async () => {
    const { db, dave } = await daveWith([{ ramo: "loja" }]);
    const { session } = await dave.start({ site: { empresa: "Atacadão", whatsapp: "11977776666" } });
    await dave.message(session.id, "loja");
    const rows = Array.from({ length: 600 }, (_, i) => `Produto ${i};Desc;Geral;${10 + i},00`).join("\n");
    const r = await dave.catalog(session.id, "produtos", `produto;descricao;categoria;preco\n${rows}\n`);
    assert.match(r.reply, /Premium/);
    assert.equal(db.data.cards.filter((c) => c.kind === "lead-premium").length, 1);
});
