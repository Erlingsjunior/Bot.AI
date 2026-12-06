import { test } from "node:test";
import assert from "node:assert/strict";
import { proximaEspera, contaComoSeguida } from "../scripts/vigia.js";

test("vigia: espera dobra a cada queda seguida e para em 1 minuto", () => {
    assert.deepEqual([1, 2, 3, 4, 5].map(proximaEspera), [2000, 4000, 8000, 16000, 32000]);
    assert.equal(proximaEspera(6), 60000);
    assert.equal(proximaEspera(50), 60000);
});

test("vigia: motor que ficou 5 min no ar zera a contagem de quedas", () => {
    assert.equal(contaComoSeguida(10 * 1000), true);
    assert.equal(contaComoSeguida(5 * 60 * 1000), false);
});
