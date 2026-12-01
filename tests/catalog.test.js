import "./setup.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadProfiles, getProfile, detectProfile } from "../src/services/branch-profiles.js";
import {
    parseCsv, parsePrice, parseMinutes, buildTemplateCsv, importCatalog, formatReport, selectCatalog,
} from "../src/services/catalog.js";
import { PromptBuilder } from "../src/config/prompt-builder.js";
import { ResponseValidator } from "../src/services/response-validator.js";

const beleza = getProfile("beleza").catalogos;
const cardapio = getProfile("alimentacao").catalogos.cardapio;
const procedimentos = getProfile("saude").catalogos.procedimentos;

// ---------------------------------------------------------------- perfis

test("detecta o perfil pelo ramo (com ou sem acento, frase livre)", () => {
    assert.equal(detectProfile("Barbearia").id, "beleza");
    assert.equal(detectProfile("salão de beleza feminino").id, "beleza");
    assert.equal(detectProfile("Pizzaria").id, "alimentacao");
    assert.equal(detectProfile("clinica odontologica").id, "saude");
    assert.equal(detectProfile("Psicóloga").id, "saude");
    assert.equal(detectProfile("pet shop").id, "comercio");
    assert.equal(detectProfile("Estúdio de Tatuagem").id, "beleza");
    assert.equal(detectProfile("consultoria de marketing").id, "generico");
});

test("todo perfil tem modelos válidos e exemplos que passam na própria revisão", () => {
    for (const profile of Object.values(loadProfiles())) {
        assert.ok(profile.perguntasExtras?.length, `${profile.id} sem perguntas extras`);
        for (const [key, cat] of Object.entries(profile.catalogos)) {
            const r = importCatalog(buildTemplateCsv(cat), cat);
            assert.ok(r.ok, `${profile.id}/${key}: modelo não passa na revisão: ${JSON.stringify(r.errors)}`);
            assert.ok(r.items.length >= 1);
        }
    }
});

// ---------------------------------------------------------------- leitura

test("CSV: ; ou , , aspas, BOM e quebra de linha dentro de aspas", () => {
    assert.deepEqual(parseCsv('﻿a;b\r\n1;"x;y"\r\n').rows, [["a", "b"], ["1", "x;y"]]);
    assert.deepEqual(parseCsv('a,b\n"linha\nnova","aspas ""duplas"""').rows, [["a", "b"], ["linha\nnova", 'aspas "duplas"']]);
});

test("preços em vários formatos", () => {
    const ok = { "299,00": 299, "R$ 299,90": 299.9, "299": 299, "299.90": 299.9, "1.299,90": 1299.9, "299 reais": 299, "1,299.90": 1299.9, "grátis": 0 };
    for (const [raw, v] of Object.entries(ok)) assert.equal(parsePrice(raw).value, v, raw);
    assert.equal(parsePrice("a combinar").ok, false);
    assert.equal(parsePrice("").empty, true);
});

test("durações em vários formatos", () => {
    const ok = { "60": 60, "60 min": 60, "1h": 60, "1h30": 90, "1:30": 90, "90 minutos": 90, "2 horas": 120 };
    for (const [raw, v] of Object.entries(ok)) assert.equal(parseMinutes(raw).value, v, raw);
    assert.equal(parseMinutes("uma hora").ok, false);
});

// ---------------------------------------------------------------- revisão

test("exemplo do Erling: escova para alisar cabelo, R$ 299,00", () => {
    const csv = "produto;descricao;preco\nEscova para alisar cabelo;Vai formol;299,00\n";
    const r = importCatalog(csv, beleza.produtos);
    assert.ok(r.ok);
    assert.deepEqual(r.items[0], {
        id: "escova-para-alisar-cabelo", name: "Escova para alisar cabelo", description: "Vai formol", price: 299,
    });
});

test("cabeçalho com acento, maiúsculas e apelidos é reconhecido", () => {
    const csv = "Nome do Produto;Informações;Valor\nPomada;120 g;R$ 45,90\n";
    const r = importCatalog(csv, beleza.produtos);
    assert.ok(r.ok, JSON.stringify(r.errors));
    assert.equal(r.items[0].price, 45.9);
});

test("erros apontam a linha certa e o motivo", () => {
    const csv = [
        "produto;descricao;preco",
        "Shampoo;300 ml;39,90", // linha 2 ok
        ";sem nome;20,00", // linha 3: sem nome
        "Condicionador;;a combinar", // linha 4: preço inválido
        "Máscara;;", // linha 5: sem preço
    ].join("\n");
    const r = importCatalog(csv, beleza.produtos);
    assert.equal(r.ok, false);
    assert.equal(r.items.length, 1);
    assert.deepEqual(r.errors.map((e) => e.linha), [3, 4, 5]);
    assert.match(r.errors[1].msg, /a combinar/);
    const report = formatReport(r, "planilha de produtos");
    assert.match(report, /Linha 4/);
});

test("coluna obrigatória faltando: rejeita a planilha inteira", () => {
    const r = importCatalog("produto;descricao\nShampoo;300 ml\n", beleza.produtos);
    assert.equal(r.ok, false);
    assert.match(r.errors[0].msg, /Faltam colunas obrigatórias: preco/);
});

test("avisos: duplicado, preço fora da curva, coluna estranha, acentos quebrados", () => {
    const csv = [
        "produto;preco;cor",
        "Esmalte vermelho;12,90;x",
        "Esmalte azul;12,90;x",
        "Esmalte verde;13,90;x",
        "Esmalte rosa;1290;x", // faltou a vírgula
        "Esmalte vermelho;12,90;x", // duplicado
        "Removedor Ã©ter;9,90;x",
    ].join("\n");
    const r = importCatalog(csv, beleza.produtos);
    assert.ok(r.ok);
    const msgs = r.warnings.map((w) => w.msg).join("\n");
    assert.match(msgs, /"cor" não faz parte do modelo/);
    assert.match(msgs, /já aparece na linha 2/);
    assert.match(msgs, /Esmalte rosa.*bem diferente/);
    assert.match(msgs, /acentos estão quebrados/);
    assert.equal(r.items.length, 5);
});

test("serviço sem duração é erro (o bot precisa dela para a agenda)", () => {
    const r = importCatalog("servico;preco;duracao_min\nCorte;50;\n", beleza.servicos);
    assert.equal(r.ok, false);
    assert.match(r.errors[0].msg, /duração/);
});

test("cardápio de pizzaria: um item por tamanho; tamanho vazio é ignorado", () => {
    const csv = buildTemplateCsv(cardapio);
    const r = importCatalog(csv, cardapio);
    assert.ok(r.ok);
    const names = r.items.map((i) => i.name);
    assert.ok(names.includes("Calabresa (broto)"));
    assert.ok(names.includes("Calabresa (grande)"));
    assert.ok(!names.some((n) => n.startsWith("Brigadeiro (broto)")));
    assert.ok(names.includes("Refrigerante lata"), "um só preço: sem sufixo de tamanho");
    assert.equal(r.items.find((i) => i.name === "Calabresa (média)").price, 54.9);
});

test("cardápio com coluna única 'preço' (sem tamanhos) também funciona", () => {
    const r = importCatalog("sabor;ingredientes;preço\nMussarela;queijo e orégano;59,90\n", cardapio);
    assert.ok(r.ok, JSON.stringify(r.errors));
    assert.equal(r.items[0].name, "Mussarela");
    assert.equal(r.items[0].price, 59.9);
});

test("consultório: duração em '1h30' e convênio sim/não", () => {
    const r = importCatalog("procedimento;preco;duracao_min;convenio\nAvaliação;250;1h30;sim\nRetorno;150;50;não\n", procedimentos);
    assert.ok(r.ok, JSON.stringify(r.errors));
    assert.equal(r.items[0].duration, 90);
    assert.equal(r.items[0].insurance, true);
    assert.equal(r.items[1].insurance, false);
});

// ---------------------------------------------------------------- no atendimento

test("produtos entram no prompt e seus preços passam no validador", async () => {
    const b = new PromptBuilder();
    await b.loadClient("pizzaria-roma");
    const prompt = b.buildAgentPrompt();
    assert.match(prompt, /# PRODUTOS À VENDA/);
    assert.match(prompt, /Calabresa \(grande\): R\$ 69,90 — Molho de tomate/);

    const v = new ResponseValidator(b.getConfig());
    assert.ok(v.check("A Calabresa grande sai por R$ 69,90.").ok);
    assert.ok(v.check("Duas calabresas grandes: R$ 139,80.").ok, "quantidade");
    assert.ok(v.check("Calabresa grande + refrigerante: R$ 76,90.").ok, "soma");
    assert.equal(v.check("A Calabresa grande sai por R$ 58,40.").ok, false);
});

test("catálogo grande: só os itens relevantes vão para o prompt", () => {
    const items = Array.from({ length: 200 }, (_, i) => ({ name: `Produto ${i}`, price: 10 + i }));
    items[150] = { name: "Escova alisadora", description: "sem formol", price: 299 };
    const sel = selectCatalog(items, "vocês têm escova alisadora?", 60);
    assert.equal(sel.length, 60);
    assert.ok(sel.some((i) => i.name === "Escova alisadora"));
});
