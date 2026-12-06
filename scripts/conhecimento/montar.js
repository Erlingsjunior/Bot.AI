#!/usr/bin/env node
/**
 * MONTAR A BASE: páginas baixadas → pedaços → vetores → data/conhecimento/bases/<base>/
 *
 *   node scripts/conhecimento/montar.js                      # base "m365", modelo local-e5
 *   node scripts/conhecimento/montar.js --modelo nvidia      # outro modelo (para comparar)
 *   node scripts/conhecimento/montar.js --base m365-teste --fontes power-automate
 *   node scripts/conhecimento/montar.js --receitas           # base "m365-receitas" (as NOSSAS receitas, só as verificadas)
 *
 * Todo pedaço ganha códigos de assunto (área + aplicativos, ver assuntos.json):
 * são as gavetas do carrossel que a busca abre antes de procurar.
 *
 * Só entram as fontes ATIVAS (licença aberta) — a menos que --fontes liste
 * outra explicitamente E ela tenha sido baixada com autorização.
 * Vetores de pedaços que não mudaram são reaproveitados da montagem anterior
 * (nada de recalcular tudo a cada atualização).
 */
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { FONTES, fonte as acharFonte } from "./fontes.js";
import { dividir } from "./ler.js";
import { criarEmbedder, recusados } from "../../src/services/conhecimento/embeddings.js";
import { PASTA_BASES, textoDoPedaco } from "../../src/services/conhecimento/base.js";
import { MapaDeAssuntos } from "../../src/services/conhecimento/assuntos.js";
import { carregarReceitas, verificada } from "./receitas.js";

const PAGINAS = path.join(process.cwd(), "data", "conhecimento", "paginas");

function arg(nome, padrao) {
    const i = process.argv.indexOf(`--${nome}`);
    return i > 0 ? process.argv[i + 1] : padrao;
}

const soReceitas = process.argv.includes("--receitas");
const nomeBase = arg("base", soReceitas ? "m365-receitas" : "m365");
const arquivoAssuntos = arg("assuntos", path.join(process.cwd(), "src", "agentes", "especialista-m365", "assuntos.json"));
const modelo = arg("modelo", process.env.CONHECIMENTO_EMBEDDINGS || "local-e5");
const fontesPedidas = arg("fontes", "")
    .split(",")
    .filter(Boolean);
const arquivoVetores = (m) => `vetores-${m.replace(/[^a-z0-9.-]+/gi, "_")}.bin`;
const hash = (t) => crypto.createHash("sha1").update(t).digest("hex").slice(0, 16);

async function lerPaginas(fonte) {
    const dir = path.join(PAGINAS, fonte.id);
    const arqs = (await fs.readdir(dir).catch(() => [])).filter((a) => a.endsWith(".json")).sort();
    return Promise.all(arqs.map(async (a) => JSON.parse(await fs.readFile(path.join(dir, a), "utf8"))));
}

/** vetores da montagem anterior, por hash do texto (para reaproveitar) */
async function vetoresAnteriores(dir) {
    const mapa = new Map();
    try {
        const info = JSON.parse(await fs.readFile(path.join(dir, "info.json"), "utf8"));
        if (info.modelo !== modelo) return mapa;
        const pedacos = JSON.parse(await fs.readFile(path.join(dir, "pedacos.json"), "utf8"));
        const buf = await fs.readFile(path.join(dir, arquivoVetores(modelo)));
        const M = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
        pedacos.forEach((p, i) => p.hash && mapa.set(p.hash, M.slice(i * info.dim, (i + 1) * info.dim)));
    } catch {
        // primeira montagem
    }
    return mapa;
}

async function main() {
    const fontes = soReceitas ? [] : fontesPedidas.length ? fontesPedidas.map(acharFonte).filter(Boolean) : FONTES.filter((f) => f.ativa);
    for (const f of fontes) {
        if (!f.ativa) console.warn(`⚠️  ${f.id} está DESLIGADA (licença ${f.licenca}): só use se houver autorização.`);
    }
    const mapa = await fs.access(arquivoAssuntos).then(() => MapaDeAssuntos.deArquivo(arquivoAssuntos), () => null);

    // 1) pedaços
    const pedacos = [];
    const resumo = {};
    if (soReceitas) {
        // só entra receita VERIFICADA (pela equipe ou pelo verificador nas fontes oficiais)
        const todas = await carregarReceitas();
        const receitas = process.argv.includes("--incluir-pendentes") ? todas : todas.filter(verificada);
        if (receitas.length < todas.length) console.log(`⏸️  ${todas.length - receitas.length} receitas pendentes de verificação ficaram de fora (npm run conhecimento:verificar)`);
        for (const r of receitas) {
            r.hash = hash(`${modelo}
${textoDoPedaco(r)}`);
            pedacos.push(r);
        }
        resumo.receitas = { nome: "Receitas da equipe (texto nosso)", licenca: "nossa", pedacos: receitas.length };
        console.log(`🍳 receitas: ${receitas.length}`);
    }
    for (const f of fontes) {
        const paginas = await lerPaginas(f);
        let n = 0;
        for (const pg of paginas) {
            for (const p of dividir(pg, { fonte: f.id, licenca: f.licenca })) {
                if (mapa) p.assuntos = mapa.codigos(`${pg.titulo} ${pg.titulo} ${p.secao || ""} ${p.texto}`);
                p.hash = hash(`${modelo}\n${textoDoPedaco(p)}`);
                pedacos.push(p);
                n++;
            }
        }
        resumo[f.id] = { nome: f.nome, licenca: f.licenca, prova: f.prova, paginas: paginas.length, pedacos: n };
        console.log(`📄 ${f.id}: ${paginas.length} páginas → ${n} pedaços`);
    }
    if (!pedacos.length) throw new Error(soReceitas ? "nenhuma receita em data/conhecimento/receitas/" : "nenhuma página baixada. Rode antes: node scripts/conhecimento/baixar.js");
    if (mapa) {
        const cont = {};
        for (const p of pedacos) for (const c of p.assuntos || []) cont[c] = (cont[c] || 0) + 1;
        console.log("🗂️  gavetas:", Object.entries(cont).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(", "));
    }

    // 2) vetores (reaproveitando o que não mudou)
    const dir = path.join(PASTA_BASES, nomeBase);
    await fs.mkdir(dir, { recursive: true });
    const antigos = await vetoresAnteriores(dir);
    const faltam = pedacos.filter((p) => !antigos.has(p.hash));
    console.log(`🧮 modelo ${modelo}: ${pedacos.length - faltam.length} vetores reaproveitados, ${faltam.length} a calcular`);

    const embedder = criarEmbedder(modelo);
    const novos = new Map();
    const inicio = Date.now();
    for (let i = 0; i < faltam.length; i += 64) {
        const lote = faltam.slice(i, i + 64);
        const vs = await embedder.documentos(lote.map(textoDoPedaco));
        lote.forEach((p, j) => novos.set(p.hash, vs[j]));
        if ((i / 64) % 10 === 0 || i + 64 >= faltam.length) {
            const feitos = Math.min(i + 64, faltam.length);
            const seg = (Date.now() - inicio) / 1000;
            console.log(`   … ${feitos}/${faltam.length} (${(feitos / Math.max(seg, 0.001)).toFixed(0)} pedaços/s)`);
        }
    }

    if (recusados.total) console.warn(`⚠️  o serviço recusou ${recusados.total} pedaços (filtro de conteúdo): ficam sem vetor, só a busca por palavras os acha`);
    const dim = (novos.values().next().value || antigos.values().next().value).length;
    const M = new Float32Array(pedacos.length * dim);
    pedacos.forEach((p, i) => M.set(novos.get(p.hash) || antigos.get(p.hash), i * dim));

    // 3) grava (primeiro em arquivo temporário: base nunca fica pela metade)
    const grava = async (nome, dados) => {
        await fs.writeFile(path.join(dir, nome + ".novo"), dados);
        await fs.rename(path.join(dir, nome + ".novo"), path.join(dir, nome));
    };
    await grava(arquivoVetores(modelo), Buffer.from(M.buffer));
    await grava("pedacos.json", JSON.stringify(pedacos));
    const info = {
        base: nomeBase,
        modelo,
        dim,
        pedacos: pedacos.length,
        montadaEm: new Date().toISOString(),
        fontes: resumo,
        aviso: "Conteúdo de terceiros. Cada pedaço guarda sua licença e o link da fonte; cite a fonte ao usar.",
    };
    await grava("info.json", JSON.stringify(info, null, 2));
    const mb = (M.byteLength + JSON.stringify(pedacos).length) / 1e6;
    console.log(`\n✅ Base "${nomeBase}" pronta: ${pedacos.length} pedaços, vetores de ${dim} números, ${mb.toFixed(1)} MB em ${dir}`);
}

main().catch((e) => {
    console.error("❌", e.message);
    process.exit(1);
});
