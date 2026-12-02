import { test } from "node:test";
import assert from "node:assert/strict";
import { chaveAdminOk } from "../src/services/admin-auth.js";

const CHAVE = "chave-de-teste-com-mais-de-16";

test("rotas internas: só a chave certa passa", () => {
    assert.equal(chaveAdminOk({ "x-admin-key": CHAVE }, CHAVE), true);
    assert.equal(chaveAdminOk({}, CHAVE), false);
    assert.equal(chaveAdminOk({ "x-admin-key": "" }, CHAVE), false);
    assert.equal(chaveAdminOk({ "x-admin-key": CHAVE + "x" }, CHAVE), false);
    assert.equal(chaveAdminOk({ "x-admin-key": CHAVE.replace("c", "C") }, CHAVE), false);
});

test("rotas internas: sem ADMIN_KEY (ou curta demais) ninguém passa", () => {
    assert.equal(chaveAdminOk({ "x-admin-key": "" }, ""), false);
    assert.equal(chaveAdminOk({ "x-admin-key": "curta" }, "curta"), false);
});
