#!/usr/bin/env node
/**
 * COBERTURA: quantas receitas (verificadas e pendentes) temos em cada TEMA do mapa
 * (src/agentes/especialista-m365/temas.json) — o que está coberto e o que falta.
 * É a lista que guia a colheita dirigida (colher.js --temas).
 *
 *   node scripts/conhecimento/cobertura.js            # tabela no terminal + reports/especialista-m365/cobertura-AAAA-MM-DD.md
 *   node scripts/conhecimento/cobertura.js --json     # devolve só os temas que faltam, em JSON
 *
 * Receita com "tema:" usa esse tema; sem ele, vai para o tema mais parecido da
 * mesma área (pelo significado, modelo local e5).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { carregarReceitas, verificada } from "./receitas.js";
import { criarEmbedder } from "../../src/services/conhecimento/embeddings.js";

const AGENTE = path.join(process.cwd(), "src", "agentes", "especialista-m365");
const META_POR_TEMA = 3; // receitas boas por tema para considerar "coberto"
const TEMA_PARECIDO_MIN = 0.8;


export async function lerTemas() {
    const { areas } = JSON.parse(await fs.readFile(path.join(AGENTE, "temas.json"), "utf8"));
    return Object.entries(areas).flatMap(([area, a]) => a.temas.map((t) => ({ ...t, area, areaNome: a.nome })));
}

/** Liga cada receita a um tema; devolve o mapa tema → receitas */
export async function cobertura(temas, receitas, embedder = criarEmbedder("local-e5")) {
    const porTema = new Map(temas.map((t) => [t.id, []]));
    const semTema = [];
    const ids = new Set(temas.map((t) => t.id));
    const faltam = receitas.filter((r) => !ids.has(r.tema));
    if (faltam.length) {
        const vt = await embedder.documentos(temas.map((t) => `${t.areaNome}: ${t.nome}`));
        const vr = await embedder.perguntas(faltam.map((r) => `${r.titulo}\n${r.texto.slice(0, 600)}`));
        faltam.forEach((r, i) => {
            let melhor = null;
            let nota = -1;
            temas.forEach((t, j) => {
                if (t.area !== r.area) return;
                const s = vt[j].reduce((acc, x, k) => acc + x * vr[i][k], 0);
                if (s > nota) [melhor, nota] = [t, s];
            });
            if (melhor && nota >= TEMA_PARECIDO_MIN) r.temaAchado = melhor.id;
            else semTema.push(r);
        });
    }
    for (const r of receitas) {
        const id = ids.has(r.tema) ? r.tema : r.temaAchado;
        if (id) porTema.get(id).push(r);
    }
    return { porTema, semTema };
}

async function main() {
    const temas = await lerTemas();
    const receitas = await carregarReceitas();
    const { porTema, semTema } = await cobertura(temas, receitas);
    const hoje = new Date().toISOString().slice(0, 10);

    if (process.argv.includes("--json")) {
        const faltam = temas
            .map((t) => ({ ...t, temos: porTema.get(t.id).filter(verificada).length }))
            .filter((t) => t.temos < META_POR_TEMA);
        console.log(JSON.stringify(faltam, null, 2));
        return;
    }

    const linhas = [`# Cobertura da biblioteca por tema — ${hoje}`, "", `Meta: ${META_POR_TEMA} receitas verificadas por tema. ✅ coberto · 🟡 começado · ⬜ vazio · 🛡️ compliance`, ""];
    const resumo = { temas: temas.length, cobertos: 0, comecados: 0, vazios: 0, conformidade: 0, conformidadeVazios: 0 };
    let areaAtual = "";
    for (const t of temas) {
        if (t.area !== areaAtual) {
            areaAtual = t.area;
            linhas.push("", `## ${t.area} — ${t.areaNome}`, "", "| | tema | prioridade | verificadas | pendentes |", "|---|---|---|---|---|");
        }
        const rs = porTema.get(t.id);
        const ok = rs.filter(verificada).length;
        const pend = rs.length - ok;
        const sinal = ok >= META_POR_TEMA ? "✅" : rs.length ? "🟡" : "⬜";
        if (sinal === "✅") resumo.cobertos++;
        else if (sinal === "🟡") resumo.comecados++;
        else resumo.vazios++;
        if (t.conformidade) {
            resumo.conformidade++;
            if (!rs.length) resumo.conformidadeVazios++;
        }
        linhas.push(`| ${sinal}${t.conformidade ? " 🛡️" : ""} | ${t.nome} \`${t.id}\` | ${t.prioridade} | ${ok} | ${pend} |`);
    }
    linhas.splice(
        4,
        0,
        `**${resumo.temas} temas** em ${new Set(temas.map((t) => t.area)).size} áreas: ${resumo.cobertos} cobertos, ${resumo.comecados} começados, ${resumo.vazios} vazios. ` +
            `Compliance: ${resumo.conformidade} temas, ${resumo.conformidadeVazios} vazios. Receitas sem tema: ${semTema.length}.`
    );
    if (semTema.length) linhas.push("", "## Receitas sem tema (rever o mapa)", "", ...semTema.map((r) => `- ${r.codigo} ${r.titulo}`));
    const dir = path.join(process.cwd(), "reports", "especialista-m365");
    await fs.mkdir(dir, { recursive: true });
    const arq = path.join(dir, `cobertura-${hoje}.md`);
    await fs.writeFile(arq, linhas.join("\n") + "\n");
    console.log(linhas.slice(0, 6).join("\n"));
    console.log(`\n📄 ${arq}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((e) => {
        console.error("❌", e.message);
        process.exit(1);
    });
}
