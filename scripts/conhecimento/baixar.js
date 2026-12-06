#!/usr/bin/env node
/**
 * BAIXAR AS PÁGINAS DAS FONTES ATIVAS
 *
 *   node scripts/conhecimento/baixar.js                 # todas as fontes ativas
 *   node scripts/conhecimento/baixar.js power-automate  # só uma
 *   node scripts/conhecimento/baixar.js --incluir-desligadas copilot-m365   # só com autorização!
 *
 * Lê o sumário (toc.json) de cada fonte, filtra os galhos e baixa cada página
 * em português (se a página não existir em pt-BR, em inglês). Guarda só o
 * TEXTO limpo em data/conhecimento/paginas/<fonte>/ (fora do Git).
 * Pode ser interrompido e rodado de novo: o que já foi baixado é pulado
 * (use --renovar para baixar tudo de novo).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { FONTES } from "./fontes.js";
import { pathToFileURL } from "node:url";
import { paginaDoLearn } from "./ler.js";

const PASTA = path.join(process.cwd(), "data", "conhecimento", "paginas");
const PAUSA_MS = 250; // educado com o servidor da Microsoft
const args = process.argv.slice(2);
const renovar = args.includes("--renovar");
const incluirDesligadas = args.includes("--incluir-desligadas");
const pedidas = args.filter((a) => !a.startsWith("--"));

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function buscar(url, tentativas = 3) {
    for (let i = 1; ; i++) {
        try {
            const res = await fetch(url, { headers: { "User-Agent": "botai-conhecimento/1.0" }, redirect: "follow" });
            if (res.status === 404) return { status: 404 };
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return { status: 200, url: res.url, texto: await res.text() };
        } catch (e) {
            if (i >= tentativas) throw e;
            await esperar(1000 * i);
        }
    }
}

/** Lista de páginas do sumário, já filtrada, como URLs absolutas */
export function paginasDoSumario(toc, fonte) {
    const urls = new Set();
    const andar = (itens, dentro) => {
        for (const it of itens || []) {
            const ok = dentro || !fonte.galhos || fonte.galhos.includes(it.toc_title);
            if (ok && it.href) {
                const u = new URL(it.href, fonte.base);
                u.hash = "";
                u.search = "";
                const s = u.toString();
                const naMesmaSecao = s.startsWith(fonte.base);
                const excluida = (fonte.excluir || []).some((re) => re.test(s));
                if (naMesmaSecao && !excluida) urls.add(s);
            }
            andar(it.children, ok);
        }
    };
    andar(toc.items, false);
    return [...urls].slice(0, fonte.maxPaginas || Infinity);
}

function arquivoDa(url) {
    return url.replace(/^https?:\/\/[^/]+\/[a-z]{2}-[a-z]{2}\//, "").replace(/[^a-z0-9]+/gi, "_").slice(0, 150) + ".json";
}

async function baixarFonte(fonte) {
    console.log(`\n📚 ${fonte.nome}\n   licença: ${fonte.licenca} — ${fonte.prova}`);
    const pasta = path.join(PASTA, fonte.id);
    await fs.mkdir(pasta, { recursive: true });
    const toc = await buscar(fonte.sumario);
    if (toc.status !== 200) throw new Error(`sumário não encontrado: ${fonte.sumario}`);
    const urls = paginasDoSumario(JSON.parse(toc.texto), fonte);
    console.log(`   ${urls.length} páginas no sumário (depois dos filtros)`);

    let novas = 0, puladas = 0, emIngles = 0, falhas = 0;
    for (const [i, url] of urls.entries()) {
        const arq = path.join(pasta, arquivoDa(url));
        if (!renovar && (await fs.stat(arq).catch(() => null))) {
            puladas++;
            continue;
        }
        try {
            let r = await buscar(url);
            let final = url;
            if (r.status === 404) {
                final = url.replace("/pt-br/", "/en-us/");
                r = await buscar(final);
                if (r.status === 200) emIngles++;
            }
            if (r.status !== 200) throw new Error("não existe");
            // redirecionou para fora da seção (página aposentada): ignora
            const pagina = paginaDoLearn(r.texto, final.replace(/\/$/, ""));
            if (!pagina || pagina.texto.length < 150) throw new Error("sem artigo");
            await fs.writeFile(arq, JSON.stringify({ ...pagina, fonte: fonte.id, licenca: fonte.licenca }, null, 1));
            novas++;
        } catch (e) {
            falhas++;
            console.warn(`   ⚠️  ${url}: ${e.message}`);
        }
        if ((i + 1) % 25 === 0) console.log(`   … ${i + 1}/${urls.length}`);
        await esperar(PAUSA_MS);
    }
    console.log(`   ✅ novas: ${novas} | já tinha: ${puladas} | só em inglês: ${emIngles} | falhas: ${falhas}`);
}

async function main() {
    const escolhidas = FONTES.filter((f) => f.sumario && !f.soLink)
        .filter((f) => (pedidas.length ? pedidas.includes(f.id) : f.ativa))
        .filter((f) => {
            if (f.ativa || incluirDesligadas) return true;
            console.warn(`⛔ ${f.id} está DESLIGADA (licença: ${f.licenca}). Só com autorização: use --incluir-desligadas`);
            return false;
        });
    for (const f of escolhidas) await baixarFonte(f);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((e) => {
        console.error("❌", e.message);
        process.exit(1);
    });
}
