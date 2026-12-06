#!/usr/bin/env node
/**
 * COLHEITA: alimenta a NOSSA biblioteca de receitas a partir da internet (inglês e
 * português). Roda de tempos em tempos; na hora do atendimento o agente só consulta
 * a biblioteca, nunca a internet.
 *
 * Três jeitos de colher:
 *   npm run conhecimento:colher                         # FEEDS: blogs e fóruns (5 itens novos por fonte)
 *   npm run conhecimento:colher -- --temas --quantos 10 # TEMAS: enche os temas vazios do mapa (temas.json)
 *        --conformidade  só temas de compliance · --areas RH,FIN · --tema CPL-dlp
 *   npm run conhecimento:colher -- --responder --quantos 10   # PERGUNTAS abertas do compêndio
 *   (todos aceitam --seco: só mostra o que faria, sem gastar IA)
 *
 * Cuidados:
 *   - robots.txt de cada site (e o pedido de "IA não usar") é respeitado; YouTube e Reddit fora;
 *   - o texto original fica só na memória; o que guardamos é a dica com NOSSAS palavras;
 *   - fóruns: lê a conversa inteira (pergunta + respostas); a pergunta vai para o
 *     compêndio de perguntas reais (data/conhecimento/perguntas/compendio.json);
 *   - TODA dica passa pelo VERIFICADOR (ia.js), que confere cada passo na documentação
 *     oficial da Microsoft: confirmada ou corrigida entra; o resto vai para
 *     receitas/_descartadas/ com o motivo. Dica errada não entra.
 *
 * Grava em data/conhecimento/receitas/colheita/AAAA-MM-DD.md. Depois: npm run conhecimento:receitas
 * ⛔ Usa a API PAGA: desligado por padrão; só roda com PERMITIR_API_PAGA=1 (ver api-paga.js).
 * Modelo: COLHEITA_MODELO (padrão: o mais barato, claude-haiku-5-5). --seco não gasta nada.
 */
import "dotenv/config";
import { exigirApiPaga } from "./api-paga.js";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { FONTES_COLHEITA, PROIBIDOS } from "./colheita-fontes.js";
import { decodificar, htmlParaTexto } from "./ler.js";
import { carregarReceitas, proximoCodigo, receitaParaMarkdown, verificada, PASTA_RECEITAS } from "./receitas.js";
import { extrairDicas, verificarDica, pesquisarDicas, gasto, custoUSD, TEMAS } from "./ia.js";
import { Compendio } from "./compendio.js";
import { cobertura, lerTemas } from "./cobertura.js";
import { criarEmbedder } from "../../src/services/conhecimento/embeddings.js";

const AGENTE_UA = "BibliotecaM365/1.0 (colheita de dicas; respeita robots.txt)";
const PASTA_COLHEITA = path.join(process.cwd(), "data", "conhecimento", "colheita");
const PARECIDA_DEMAIS = 0.93; // semelhança (e5) a partir da qual a dica é repetida
const TEXTO_MAX = 14000; // letras do artigo mandadas à IA

// ─── feed (RSS e Atom) ──────────────────────────────────────────────────
function campo(bloco, ...nomes) {
    for (const n of nomes) {
        const m = bloco.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, "i"));
        if (m) return m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1").trim();
    }
    return "";
}

/** Itens de um feed: título, link, data, resumo e (se vier) o texto completo em HTML */
export function lerFeed(xml) {
    const itens = [];
    for (const m of String(xml).matchAll(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi)) {
        const b = m[0];
        let link = campo(b, "link");
        if (!link) link = (b.match(/<link[^>]*rel="alternate"[^>]*href="([^"]+)"/i) || b.match(/<link[^>]*href="([^"]+)"/i) || [])[1] || "";
        const data = campo(b, "pubDate", "published", "updated", "dc:date");
        // muitos feeds (ex.: Tech Community) mandam o artigo inteiro no resumo, em HTML escapado
        const bruto = campo(b, "description", "summary");
        const resumoHtml = /<[a-z]/i.test(bruto) ? bruto : decodificar(bruto);
        const conteudo = campo(b, "content:encoded", "content");
        itens.push({
            titulo: decodificar(campo(b, "title").replace(/<[^>]+>/g, "")).trim(),
            link: decodificar(link).trim(),
            data: data ? new Date(data) : null,
            resumo: decodificar(resumoHtml.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim(),
            html: conteudo || (resumoHtml.length > 1500 ? resumoHtml : ""),
        });
    }
    return itens.filter((i) => /^https:\/\//.test(i.link));
}

// ─── robots.txt ─────────────────────────────────────────────────────────
/**
 * Regras do robots.txt para o nosso robô (grupo "*").
 * bloqueiaIA: o site pede para IA não usar o conteúdo (Content-Signal ai-input/ai-train=no,
 * ou proíbe robôs de IA conhecidos no site inteiro) — então nem lemos.
 */
export function regrasDoRobots(txt) {
    const grupos = [];
    let atual = null;
    let ultimaFoiAgente = false;
    for (const bruta of String(txt).split(/\r?\n/)) {
        const linha = bruta.replace(/#.*/, "").trim();
        const m = linha.match(/^([a-z-]+)\s*:\s*(.*)$/i);
        if (!m) continue;
        const [, chave, valor] = [m[0], m[1].toLowerCase(), m[2].trim()];
        if (chave === "user-agent") {
            if (!ultimaFoiAgente || !atual) grupos.push((atual = { agentes: [], regras: [], sinais: "" }));
            atual.agentes.push(valor.toLowerCase());
            ultimaFoiAgente = true;
            continue;
        }
        ultimaFoiAgente = false;
        if (!atual) continue;
        if (chave === "allow" || chave === "disallow") atual.regras.push({ permite: chave === "allow", caminho: valor });
        if (chave === "content-signal") atual.sinais += "," + valor.toLowerCase().replace(/\s+/g, "");
    }
    const geral = grupos.filter((g) => g.agentes.includes("*"));
    const regras = geral.flatMap((g) => g.regras).filter((r) => r.caminho);
    const sinais = geral.map((g) => g.sinais).join(",");
    const robosDeIA = /^(claudebot|claude-web|anthropic-ai|gptbot|ccbot|google-extended)$/;
    const bloqueiaIA =
        /ai-input=no|ai-train=no/.test(sinais) ||
        grupos.some((g) => g.agentes.some((a) => robosDeIA.test(a)) && g.regras.some((r) => !r.permite && r.caminho === "/"));
    const casa = (caminho, padrao) => {
        const re = new RegExp("^" + padrao.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
        return re.test(caminho);
    };
    return {
        bloqueiaIA,
        /** o caminho pode ser lido? vale a regra mais longa que casar (como o Google faz) */
        permite(caminho) {
            let melhor = null;
            for (const r of regras) if (casa(caminho, r.caminho) && (!melhor || r.caminho.length > melhor.caminho.length)) melhor = r;
            return !melhor || melhor.permite;
        },
    };
}

// receitaParaMarkdown mora em receitas.js (reexportada aqui para quem já usava)
export { receitaParaMarkdown };

// ─── utilidades ─────────────────────────────────────────────────────────
function arg(nome, padrao) {
    const i = process.argv.indexOf(`--${nome}`);
    return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : padrao;
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const ultimoAcesso = new Map(); // site → hora do último pedido (1 por segundo por site)
async function baixar(url) {
    const site = new URL(url).hostname;
    for (;;) {
        const falta = (ultimoAcesso.get(site) || 0) + 1000 - Date.now();
        if (falta <= 0) break;
        await espera(falta);
    }
    ultimoAcesso.set(site, Date.now());
    const r = await fetch(url, { headers: { "User-Agent": AGENTE_UA, Accept: "text/html,application/xml;q=0.9,*/*;q=0.8" }, signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
}

const robotsDoSite = new Map();
async function podeLer(url) {
    const u = new URL(url);
    if (PROIBIDOS.test(u.hostname)) return { ok: false, motivo: "site fora da colheita (termos de uso)" };
    if (!robotsDoSite.has(u.host)) {
        robotsDoSite.set(u.host, await baixar(`${u.origin}/robots.txt`).then(regrasDoRobots, () => regrasDoRobots("")));
    }
    const r = robotsDoSite.get(u.host);
    if (r.bloqueiaIA) return { ok: false, motivo: "o site pede para IA não usar o conteúdo" };
    if (!r.permite(u.pathname + u.search)) return { ok: false, motivo: "robots.txt proíbe" };
    return { ok: true };
}

/** Texto do artigo: do feed se vier completo, senão da página (parte principal) */
async function textoDoArtigo(item) {
    const doFeed = item.html ? htmlParaTexto(item.html) : "";
    if (doFeed.length > 1500) return doFeed;
    const html = await baixar(item.link);
    // a maior <article> da página (algumas têm várias: comentários, cartões)
    const artigos = [...html.matchAll(/<article[\s\S]*?<\/article>/gi)].map((m) => m[0]).sort((a, b) => b.length - a.length);
    const miolo = artigos[0] || html.match(/<main[\s\S]*?<\/main>/i)?.[0] || html.match(/<body[\s\S]*?<\/body>/i)?.[0] || html;
    const daPagina = htmlParaTexto(miolo.replace(/<(header|footer|aside|form)[\s\S]*?<\/\1>/gi, " "));
    return daPagina.length > doFeed.length ? daPagina : doFeed;
}

/** Fórum (Tech Community): a conversa inteira — pergunta e respostas — pelo feed da própria conversa */
export function feedDaConversa(fonte, link) {
    const m = String(link).match(/#M(\d+)/);
    if (!fonte.board || !m) return null;
    return `https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/message?board.id=${fonte.board}&message.id=${m[1]}`;
}
async function textoDaConversa(fonte, item) {
    const url = feedDaConversa(fonte, item.link);
    if (!url) return textoDoArtigo(item);
    const msgs = lerFeed(await baixar(url)).filter((i) => !/^Discussion /.test(i.titulo));
    return msgs
        .map((m, i) => `${i === 0 ? "PERGUNTA" : `RESPOSTA ${i}`}: ${htmlParaTexto(m.html || m.resumo) || m.resumo}`)
        .join("\n\n");
}

// ─── a biblioteca durante a colheita ────────────────────────────────────
const textoDica = (d) => `${d.titulo}\n${[d.quando_usar, ...(d.passos || [])].join("\n")}`;
const cos = (a, b) => a.reduce((s, x, k) => s + x * b[k], 0);

class Biblioteca {
    static async abrir() {
        const b = new Biblioteca();
        b.embedder = criarEmbedder("local-e5");
        b.receitas = await carregarReceitas();
        b.codigos = b.receitas.map((r) => r.codigo);
        b.vetores = b.receitas.length ? await b.embedder.documentos(b.receitas.map((r) => `${r.titulo}\n${r.texto}`)) : [];
        b.hoje = new Date().toISOString().slice(0, 10);
        b.saida = path.join(PASTA_RECEITAS, "colheita", `${b.hoje}.md`);
        b.descartes = path.join(PASTA_RECEITAS, "_descartadas", `${b.hoje}.md`);
        b.placar = { novas: 0, corrigidas: 0, descartadas: 0, repetidas: 0 };
        return b;
    }

    async parecidaDemais(d) {
        const [v] = await this.embedder.documentos([textoDica(d)]);
        return { v, repetida: this.vetores.some((w) => cos(w, v) >= PARECIDA_DEMAIS) };
    }

    /**
     * Verifica a dica nas fontes oficiais e, se passar, grava como receita.
     * @returns {Promise<string|null>} código da receita (ou null se não entrou)
     */
    async guardar(dica, { origem = [], log = "" } = {}) {
        if (!dica.passos?.length || !dica.apps?.length) return null;
        if ((await this.parecidaDemais(dica)).repetida) {
            this.placar.repetidas++;
            console.log(`   ♻️  ${log}repetida: ${dica.titulo}`);
            return null;
        }
        const r = await verificarDica(dica);
        if (r.veredito === "erro") {
            this.placar.erros = (this.placar.erros || 0) + 1;
            console.log(`   ⏳ ${log}não deu para verificar agora (fica para a próxima): ${dica.titulo}`);
            return null;
        }
        if (r.veredito === "descartada") {
            this.placar.descartadas++;
            await anexar(this.descartes, `## ${dica.titulo}\nmotivo: ${r.motivo}\n${origem.map((u) => `origem: ${u}`).join("\n")}\n\n`, "# Dicas descartadas pelo verificador (não entram na biblioteca)\n\n");
            console.log(`   ❌ ${log}descartada: ${dica.titulo} — ${r.motivo.slice(0, 140)}`);
            return null;
        }
        const d = r.dica;
        const { v, repetida } = await this.parecidaDemais(d);
        if (repetida) {
            this.placar.repetidas++;
            return null;
        }
        const codigo = proximoCodigo(this.codigos, d.area, d.apps[0]);
        this.codigos.push(codigo);
        this.vetores.push(v);
        const md = receitaParaMarkdown(d, codigo, { tema: r.tema, leia: r.leia, origem, verificado: `ia ${this.hoje} (${r.confianca})` });
        await anexar(this.saida, md + "\n", `# Receitas colhidas em ${this.hoje} (escritas e verificadas pela IA nas fontes oficiais da Microsoft; texto nosso)\n\n`);
        this.placar.novas++;
        if (r.veredito === "corrigida") this.placar.corrigidas++;
        console.log(`   ✅ ${log}${codigo} ${d.titulo}${r.veredito === "corrigida" ? " (corrigida)" : ""}`);
        return codigo;
    }
}

async function anexar(arquivo, texto, cabecalho) {
    await fs.mkdir(path.dirname(arquivo), { recursive: true });
    const existe = await fs.stat(arquivo).catch(() => null);
    await fs.appendFile(arquivo, (existe ? "" : cabecalho) + texto);
}

/** roda tarefas com no máximo n ao mesmo tempo */
async function emParalelo(itens, n, fn) {
    let i = 0;
    await Promise.all(
        Array.from({ length: Math.min(n, itens.length) }, async () => {
            while (i < itens.length) {
                const k = i++;
                await fn(itens[k], k);
            }
        })
    );
}

// ─── os três jeitos de colher ───────────────────────────────────────────
/** 1) Feeds: blogs e fóruns */
async function colherFeeds(bib, compendio, opts) {
    const arqLidos = path.join(PASTA_COLHEITA, "lidos.json");
    const lidos = JSON.parse(await fs.readFile(arqLidos, "utf8").catch(() => "{}"));
    const fontes = opts.fontes.length ? FONTES_COLHEITA.filter((f) => opts.fontes.includes(f.id)) : FONTES_COLHEITA;
    const tarefas = [];
    for (const f of fontes) {
        console.log(`\n📡 ${f.nome} (${f.idioma})`);
        let itens;
        try {
            if (!(await podeLer(f.feed)).ok) throw new Error("robots.txt do site não permite");
            itens = lerFeed(await baixar(f.feed));
        } catch (e) {
            console.warn(`   ⚠️  feed indisponível: ${e.message}`);
            continue;
        }
        const candidatos = itens
            .filter((i) => !lidos[i.link])
            .filter((i) => !i.data || isNaN(i.data) || i.data.getTime() >= opts.desde)
            .filter((i) => !f.filtro || f.filtro.test(`${i.titulo} ${i.resumo}`))
            .slice(0, opts.max);
        console.log(`   ${itens.length} no feed, ${candidatos.length} novos para ler`);
        for (const item of candidatos) {
            const pode = await podeLer(item.link);
            if (!pode.ok) {
                console.log(`   ⏭️  ${item.titulo} — ${pode.motivo}`);
                continue;
            }
            if (opts.seco) console.log(`   👀 ${item.titulo}`);
            else tarefas.push({ f, item });
        }
    }
    if (opts.seco) return;
    await emParalelo(tarefas, opts.paralelo, async ({ f, item }) => {
        const forum = f.tipo === "forum";
        try {
            const texto = (forum ? await textoDaConversa(f, item) : await textoDoArtigo(item)).slice(0, TEXTO_MAX);
            if (texto.length < 200) throw new Error("texto curto demais");
            const r = await extrairDicas({ fonte: f.nome, titulo: item.titulo, texto, forum });
            const codigos = [];
            for (const d of r.dicas || []) {
                const c = await bib.guardar(d, { origem: [item.link], log: `[${f.id}] ` });
                if (c) codigos.push(c);
            }
            if (forum && r.pergunta?.pergunta) {
                const p = await compendio.anotar({ ...r.pergunta, origem: item.link, receita: (r.resposta_funcionou && codigos[0]) || null });
                console.log(`   ❓ [${f.id}] ${p.id} (${p.vezes}x, ${p.situacao}): ${p.pergunta}`);
            }
            lidos[item.link] = { fonte: f.id, lidoEm: bib.hoje, receitas: codigos };
            if (!r.dicas?.length && !forum) console.log(`   ·  [${f.id}] ${item.titulo} — sem dica prática`);
        } catch (e) {
            console.warn(`   ⚠️  [${f.id}] ${item.titulo}: ${e.message}`);
        }
    });
    await fs.writeFile(arqLidos, JSON.stringify(lidos, null, 2));
}

/** 2) Por tema: enche as gavetas vazias do mapa (prioridade e compliance primeiro) */
async function colherTemas(bib, opts) {
    const { porTema } = await cobertura(await lerTemas(), bib.receitas, bib.embedder);
    let fila = TEMAS.map((t) => ({ ...t, temos: porTema.get(t.id)?.filter(verificada).length || 0 }))
        .filter((t) => t.temos < 3)
        .filter((t) => !opts.soConformidade || t.conformidade)
        .filter((t) => !opts.areas.length || opts.areas.includes(t.area))
        .filter((t) => !opts.temasPedidos.length || opts.temasPedidos.includes(t.id))
        .sort((a, b) => a.prioridade - b.prioridade || (b.conformidade ? 1 : 0) - (a.conformidade ? 1 : 0) || a.temos - b.temos);
    fila = fila.slice(0, opts.quantos);
    console.log(`\n🎯 ${fila.length} temas: ${fila.map((t) => t.id).join(", ")}`);
    if (opts.seco) return;
    await emParalelo(fila, opts.paralelo, async (t) => {
        try {
            const r = await pesquisarDicas({ objetivo: `${t.nome} (área ${t.area})`, area: t.area, apps: t.apps, busca: t.busca, maximo: 3 - t.temos });
            console.log(`   🔎 ${t.id}: ${r.dicas.length} dicas achadas`);
            for (const d of r.dicas) await bib.guardar(d, { origem: r.links.slice(0, 3), log: `[${t.id}] ` });
        } catch (e) {
            console.warn(`   ⚠️  ${t.id}: ${e.message}`);
        }
    });
}

/** 3) Perguntas abertas do compêndio: pesquisa a solução e liga a receita à pergunta */
async function responderPerguntas(bib, compendio, opts) {
    const fila = compendio.abertas(opts.quantos);
    console.log(`\n❓ ${fila.length} perguntas abertas`);
    if (opts.seco) return fila.forEach((p) => console.log(`   ${p.id} (${p.vezes}x) ${p.pergunta}`));
    await emParalelo(fila, opts.paralelo, async (p) => {
        try {
            const r = await pesquisarDicas({ objetivo: `Responder a dúvida real: "${p.pergunta}"`, area: p.area, apps: p.apps, maximo: 1 });
            const codigo = r.dicas[0] ? await bib.guardar(r.dicas[0], { origem: [...p.origens.slice(0, 2), ...r.links.slice(0, 2)], log: `[${p.id}] ` }) : null;
            if (codigo) [p.receita, p.situacao] = [codigo, "respondida"];
            else p.tentativas = (p.tentativas || 0) + 1;
        } catch (e) {
            console.warn(`   ⚠️  ${p.id}: ${e.message}`);
        }
    });
}

async function main() {
    const lista = (nome) => arg(nome, "").split(",").filter(Boolean);
    const opts = {
        seco: process.argv.includes("--seco"),
        max: Number(arg("max", 5)),
        desde: Date.now() - Number(arg("desde", 180)) * 86400_000,
        fontes: lista("fontes"),
        paralelo: Number(arg("paralelo", 3)),
        quantos: Number(arg("quantos", 5)),
        soConformidade: process.argv.includes("--conformidade"),
        areas: lista("areas"),
        temasPedidos: lista("tema"),
    };
    if (!opts.seco) exigirApiPaga("A colheita com IA (colher.js)");
    const modo = process.argv.includes("--temas") ? "temas" : process.argv.includes("--responder") ? "responder" : "feeds";
    await fs.mkdir(PASTA_COLHEITA, { recursive: true });
    const bib = await Biblioteca.abrir();
    const compendio = await Compendio.abrir(bib.embedder);
    const t0 = Date.now();

    if (modo === "feeds") await colherFeeds(bib, compendio, opts);
    if (modo === "temas") await colherTemas(bib, opts);
    if (modo === "responder") await responderPerguntas(bib, compendio, opts);
    if (!opts.seco) await compendio.salvar();

    const p = bib.placar;
    console.log(
        `\n🌾 ${p.novas} receitas novas verificadas (${p.corrigidas} corrigidas pelo verificador) · ${p.descartadas} descartadas · ${p.repetidas} repetidas · ` +
            `compêndio: ${compendio.itens.length} perguntas (${compendio.itens.filter((i) => i.situacao === "aberta").length} abertas)`
    );
    console.log(`   IA: ${gasto.chamadas} chamadas, ${gasto.buscas} buscas, ≈ US$ ${custoUSD().toFixed(2)} · ${((Date.now() - t0) / 60000).toFixed(1)} min`);
    if (p.novas) console.log(`   gravado em ${bib.saida}\n   agora: npm run conhecimento:receitas`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((e) => {
        console.error(e.apiPagaBloqueada ? e.message : `❌ ${e.message}`);
        process.exit(1);
    });
}
