#!/usr/bin/env node
/**
 * MEDIR O PROMPT: tamanho (≈ tokens) e tempo da busca nas 40 perguntas da prova,
 * comparando a montagem antiga (só documentação, 10 trechos) com a nova
 * (assuntos + receitas + documentação curta).
 *
 *   node scripts/conhecimento/medir-prompt.js
 */
import fs from "node:fs/promises";
import { PromptBuilder } from "../../src/config/prompt-builder.js";
import { SemanticIndex } from "../../src/services/semantic.js";

const AGENTE = "especialista-m365";
const { perguntas } = JSON.parse(await fs.readFile(`src/agentes/${AGENTE}/prova/perguntas.json`, "utf8"));
const tokens = (t) => Math.round(t.length / 4); // ≈ 4 letras por token em português
const semIndice = new SemanticIndex({ embed: async () => null });

async function medir(nome, conhecimento) {
    const b = new PromptBuilder();
    await b.loadClient(AGENTE);
    b.getConfig().conhecimento = conhecimento;
    await b.selectSemantic("aquecer o modelo", semIndice);
    const r = { nome, total: 0, base: 0, ms: 0, comReceita: 0 };
    for (const q of perguntas) {
        const t0 = performance.now();
        const selected = await b.selectSemantic(q.pergunta, semIndice);
        r.ms += performance.now() - t0;
        const prompt = b.buildAgentPrompt(new Date(), { query: q.pergunta, selected });
        const semBase = b.buildAgentPrompt(new Date(), { query: q.pergunta, selected: { ...selected, base: null } });
        r.total += tokens(prompt);
        r.base += tokens(prompt) - tokens(semBase);
        if (selected.base?.receitas?.length) r.comReceita++;
    }
    const n = perguntas.length;
    console.log(`${nome.padEnd(34)} prompt ≈ ${Math.round(r.total / n)} tokens (base ${Math.round(r.base / n)}) · busca ${(r.ms / n).toFixed(1)} ms · com receita ${r.comReceita}/${n}`);
}

const atual = JSON.parse(await fs.readFile(`src/agentes/${AGENTE}/config.json`, "utf8")).conhecimento;
await medir("antes (só documentação, 10 trechos)", { base: "m365", trechos: 10, citarFonte: true });
await medir("agora (assuntos + receitas)", atual);
