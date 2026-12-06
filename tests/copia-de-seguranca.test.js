import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { fazerCopiaDoDia } from "../src/services/copia-de-seguranca.js";

async function cenario(conteudo = '{"conversations":{}}') {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "botai-copia-"));
    const arquivo = path.join(dir, "db.json");
    if (conteudo !== null) await fs.writeFile(arquivo, conteudo);
    return { arquivo, pasta: path.join(dir, "copias") };
}

test("cópia do dia: cria uma por dia no horário de Brasília", async () => {
    const c = await cenario();
    // 02:00 UTC do dia 6 ainda é dia 5 em Brasília
    const criada = await fazerCopiaDoDia({ ...c, agora: new Date("2026-12-06T02:00:00Z") });
    assert.equal(path.basename(criada), "db-2026-12-05.json");
    assert.equal(await fs.readFile(criada, "utf8"), '{"conversations":{}}');
});

test("cópia do dia: não refaz no mesmo dia (guarda a primeira, boa)", async () => {
    const c = await cenario();
    const agora = new Date("2026-12-05T15:00:00Z");
    await fazerCopiaDoDia({ ...c, agora });
    await fs.writeFile(c.arquivo, '{"mudou":true}');
    assert.equal(await fazerCopiaDoDia({ ...c, agora }), null);
    assert.equal(await fs.readFile(path.join(c.pasta, "db-2026-12-05.json"), "utf8"), '{"conversations":{}}');
});

test("cópia do dia: apaga as mais antigas e guarda só as últimas", async () => {
    const c = await cenario();
    for (let d = 1; d <= 5; d++) await fazerCopiaDoDia({ ...c, manter: 3, agora: new Date(`2026-12-0${d}T15:00:00Z`) });
    const ficaram = (await fs.readdir(c.pasta)).sort();
    assert.deepEqual(ficaram, ["db-2026-12-03.json", "db-2026-12-04.json", "db-2026-12-05.json"]);
});

test("cópia do dia: banco estragado não vira cópia", async () => {
    const c = await cenario("{ isto não é json");
    await assert.rejects(fazerCopiaDoDia({ ...c, agora: new Date("2026-12-05T15:00:00Z") }));
    await assert.rejects(fs.access(path.join(c.pasta, "db-2026-12-05.json")));
});

test("cópia do dia: sem banco ainda, não faz nada", async () => {
    const c = await cenario(null);
    assert.equal(await fazerCopiaDoDia({ ...c, agora: new Date("2026-12-05T15:00:00Z") }), null);
});
