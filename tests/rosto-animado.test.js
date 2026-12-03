import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseDecision, limpaExpressao, limpaExpressoes, EXPRESSOES } from "../src/services/decision.js";
import { AVATARES, ARQUIVOS_DE_AVATAR, avatarDoNegocio } from "../src/config/avatares.js";

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "web", "avatares");

test("a IA escolhe o gesto do rosto junto com a resposta", () => {
    const d = parseDecision(JSON.stringify({ acao: "responder", destino: null, resposta: "Oi! Tudo bem?", expressao: "oi" }));
    assert.equal(d.expressao, "oi");
});

test("gesto: só os da lista; sem escolha, segue a reação ou fica parado", () => {
    assert.equal(limpaExpressao("Explicando"), "explicando");
    assert.equal(limpaExpressao("dançando"), null);
    assert.equal(limpaExpressao(null, "😂"), "rindo");
    assert.equal(limpaExpressao(undefined, "🙏"), "feliz");
    assert.equal(limpaExpressao(null, "👍"), "concordando");
    assert.equal(limpaExpressao(null, "❤️"), "timida");
    assert.equal(limpaExpressao("Tímida"), "timida");
    assert.equal(limpaExpressao(null, "💀"), null);
    // pensando e escrevendo são da janela (enquanto espera), não da IA
    assert.equal(limpaExpressao("pensando"), null);
});

test("todo personagem tem foto e um vídeo para cada situação, e os arquivos existem", () => {
    for (const [nome, a] of Object.entries(AVATARES)) {
        for (const s of [...EXPRESSOES, "pensando", "escrevendo"]) assert.ok(a.videos[s]?.length, `${nome} sem vídeo de ${s}`);
        for (const f of [a.foto, ...Object.values(a.videos).flat()]) assert.ok(fs.existsSync(path.join(WEB, f)), `falta ${f}`);
    }
    assert.ok(!ARQUIVOS_DE_AVATAR.has("../.env"));
});

test("o negócio escolhe o personagem no JSON; sem escolha, sem rosto", () => {
    assert.equal(avatarDoNegocio({ web: {} }), null);
    assert.equal(avatarDoNegocio({ web: { avatar: "inexistente" } }), null);
    const m = avatarDoNegocio({ web: { avatar: "marina" } });
    assert.match(m.foto, /^\/avatares\/marina\.jpg\?v=\w+$/);
    assert.match(m.videos.oi[0], /^\/avatares\/marina-oi\.mp4\?v=\w+$/);
    assert.ok(m.videos.rindo.length >= 2, "várias risadas para sortear");
});

test("duas emoções em ordem: a janela engata uma na outra (no máximo 2, sem repetir)", () => {
    const d = parseDecision(JSON.stringify({ acao: "responder", destino: null, resposta: "Haha! Funciona assim...", expressao: ["rindo", "explicando"] }));
    assert.equal(d.expressao, "rindo");
    assert.deepEqual(d.expressoes, ["rindo", "explicando"]);
    assert.deepEqual(limpaExpressoes(["feliz", "feliz", "dançando", "oi", "tchau"]), ["feliz", "oi"]);
    assert.deepEqual(limpaExpressoes("curiosa"), ["curiosa"]);
    assert.deepEqual(limpaExpressoes(null, "😂"), ["rindo"]);
    assert.deepEqual(limpaExpressoes([]), []);
    // uma só: nada de lista extra na resposta
    assert.equal(parseDecision(JSON.stringify({ acao: "responder", resposta: "Oi", expressao: "oi" })).expressoes, undefined);
});

test("regra de todo rosto: troca sem tranco (pré-carga, esmaecimento antes do fim, aceno sem recomeçar)", () => {
    const web = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "web");
    const chat = fs.readFileSync(path.join(web, "chat.html"), "utf8");
    assert.match(chat, /URL\.createObjectURL/, "o próximo trecho já vem baixado");
    assert.match(chat, /ANTES_DO_FIM/, "troca começa antes do último quadro");
    assert.match(chat, /\.rosto video\.saindo/, "o velho fica por baixo até ser coberto");
    assert.doesNotMatch(chat, /\.loop\s*=/, "nada de loop nativo (dá tranco na volta)");
    const widget = fs.readFileSync(path.join(web, "widget.js"), "utf8");
    assert.match(widget, /v\.preload = "auto"/, "o aceno do balão já vem carregado");
    assert.match(widget, /if \(tocando \|\|/, "passar o mouse no meio não recomeça o aceno");
});
