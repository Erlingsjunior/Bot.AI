import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs/promises";
import { Database, getDatabase } from "../src/services/database.js";
import { createTempDb } from "./helpers.js";

test("conversas são isoladas por negócio", async () => {
    const db = await createTempDb();
    await db.saveConversation("barbearia", "11999990000", [{ role: "user", content: "corte" }]);
    await db.saveConversation("psicologa", "11999990000", [{ role: "user", content: "sessão" }]);

    assert.equal(db.getConversation("barbearia", "11999990000")[0].content, "corte");
    assert.equal(db.getConversation("psicologa", "11999990000")[0].content, "sessão");

    await db.clearConversation("barbearia", "11999990000");
    assert.equal(db.getConversation("barbearia", "11999990000").length, 0);
    assert.equal(db.getConversation("psicologa", "11999990000").length, 1);
});

test("telefone formatado ou não aponta para a mesma conversa", async () => {
    const db = await createTempDb();
    await db.saveConversation("x", "(11) 99999-0000", [{ role: "user", content: "oi" }]);
    assert.equal(db.getConversation("x", "11999990000").length, 1);
});

test("checkAvailability detecta horário idêntico e sobreposição", async () => {
    const db = await createTempDb();
    await db.saveAppointment({
        clientId: "b", telefone: "1", nome: "A", servicos: ["s"],
        data: "2030-01-07", hora: "10:00", duracao: 60,
    });

    assert.equal(await db.checkAvailability("2030-01-07", "10:00", "b", 30), false);
    assert.equal(await db.checkAvailability("2030-01-07", "10:30", "b", 30), false, "começa no meio");
    assert.equal(await db.checkAvailability("2030-01-07", "09:30", "b", 60), false, "termina no meio");
    assert.equal(await db.checkAvailability("2030-01-07", "11:00", "b", 30), true, "logo depois");
    assert.equal(await db.checkAvailability("2030-01-07", "09:00", "b", 60), true, "logo antes");
});

test("agenda de um negócio não bloqueia outro negócio", async () => {
    const db = await createTempDb();
    await db.saveAppointment({
        clientId: "b", telefone: "1", nome: "A", servicos: ["s"],
        data: "2030-01-07", hora: "10:00", duracao: 60,
    });
    assert.equal(await db.checkAvailability("2030-01-07", "10:00", "outro", 60), true);
});

test("agendamento cancelado libera o horário", async () => {
    const db = await createTempDb();
    const id = await db.saveAppointment({
        clientId: "b", telefone: "1", nome: "A", servicos: ["s"],
        data: "2030-01-07", hora: "10:00", duracao: 60,
    });
    await db.cancelAppointment(id);
    assert.equal(await db.checkAvailability("2030-01-07", "10:00", "b", 60), true);
});

test("sugestões: até 3, livres e dentro do expediente", async () => {
    const db = await createTempDb();
    await db.saveAppointment({
        clientId: "b", telefone: "1", nome: "A", servicos: ["s"],
        data: "2030-01-07", hora: "10:00", duracao: 60,
    });

    const sug = await db.getSuggestedTimes("2030-01-07", "10:00", "b", {
        duration: 60, hours: { start: "09:00", end: "12:00" }, interval: 30,
    });

    assert.ok(sug.length > 0 && sug.length <= 3);
    for (const s of sug) {
        assert.equal(await db.checkAvailability(s.date, s.time, "b", 60), true, `${s.time} deveria estar livre`);
        assert.ok(s.time >= "09:00" && s.time <= "11:00", `${s.time} fora do expediente`);
    }
});

test("sugestões vazias quando o dia está cheio", async () => {
    const db = await createTempDb();
    await db.saveAppointment({
        clientId: "b", telefone: "1", nome: "A", servicos: ["s"],
        data: "2030-01-07", hora: "09:00", duracao: 180,
    });
    const sug = await db.getSuggestedTimes("2030-01-07", "10:00", "b", {
        duration: 60, hours: { start: "09:00", end: "12:00" },
    });
    assert.deepEqual(sug, []);
});

test("trial: ativo, expira, converte e não duplica", async () => {
    const db = await createTempDb();
    await db.startTrial("loja", "11");
    await db.startTrial("loja", "11");
    assert.equal(db.data.trials.length, 1, "startTrial não deve duplicar");
    assert.equal(db.isTrialActive("loja"), true);

    db.data.trials[0].expiresAt = new Date(Date.now() - 1000).toISOString();
    assert.equal(db.isTrialActive("loja"), false);

    assert.equal(await db.convertTrial("loja"), true, "pagamento após expirar deve reativar");
    assert.equal(db.isTrialActive("loja"), true);
});

test("negócio sem trial registrado não está ativo", async () => {
    const db = await createTempDb();
    assert.equal(db.isTrialActive("fantasma"), false);
});

test("gravações simultâneas deixam o arquivo íntegro e completo", async () => {
    const db = await createTempDb();
    await Promise.all(
        Array.from({ length: 30 }, (_, i) =>
            db.saveConversation("c", `1100000${String(i).padStart(4, "0")}`, [{ role: "user", content: `m${i}` }])
        )
    );
    await db.save();

    const onDisk = JSON.parse(await fs.readFile(db.filePath, "utf8"));
    assert.equal(Object.keys(onDisk.conversations).length, 30);
});

test("dados persistem entre reinícios", async () => {
    const db = await createTempDb();
    await db.startTrial("persistente", "11");
    const db2 = new Database(db.filePath);
    await db2.init();
    assert.equal(db2.isTrialActive("persistente"), true);
});

test("banco corrompido NÃO é sobrescrito", async () => {
    const db = await createTempDb();
    await fs.writeFile(db.filePath, "{ isso não é json");
    const db2 = new Database(db.filePath);
    await assert.rejects(() => db2.init(), /ilegível/);
    assert.equal(await fs.readFile(db.filePath, "utf8"), "{ isso não é json");
});

test("getDatabase devolve sempre a mesma instância", () => {
    assert.equal(getDatabase(), getDatabase());
});

test("sessões web diferentes nunca se misturam (chave preserva o identificador)", async () => {
    const { contactKey } = await import("../src/services/database.js");
    assert.notEqual(contactKey("web-a1b2c3"), contactKey("web-x9y8z3"));
    assert.equal(contactKey("(11) 98888-7777"), "11988887777");
    const db = await createTempDb();
    await db.saveConversation("tisunami", "web-aaa111", [{ role: "user", content: "visitante A" }]);
    await db.saveConversation("tisunami", "web-bbb111", [{ role: "user", content: "visitante B" }]);
    assert.equal(db.getConversation("tisunami", "web-aaa111")[0].content, "visitante A");
    assert.equal(db.getConversation("tisunami", "web-bbb111")[0].content, "visitante B");
});
