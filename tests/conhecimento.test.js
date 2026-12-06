import "./setup.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { paginaDoLearn, htmlParaTexto, dividir, lerMarkdown } from "../scripts/conhecimento/ler.js";
import { paginasDoSumario } from "../scripts/conhecimento/baixar.js";
import { FONTES } from "../scripts/conhecimento/fontes.js";
import { BaseDeConhecimento, registrarBase, palavras } from "../src/services/conhecimento/base.js";
import { normalizar } from "../src/services/conhecimento/embeddings.js";
import { PromptBuilder } from "../src/config/prompt-builder.js";
import { SemanticIndex } from "../src/services/semantic.js";
import { MapaDeAssuntos } from "../src/services/conhecimento/assuntos.js";
import { lerReceitas, proximoCodigo, receitaParaDica, substituirReceita, verificada } from "../scripts/conhecimento/receitas.js";
import { Compendio } from "../scripts/conhecimento/compendio.js";
import fsp from "node:fs/promises";
import os from "node:os";
import pathMod from "node:path";
import { lerFeed, regrasDoRobots, receitaParaMarkdown, feedDaConversa } from "../scripts/conhecimento/colher.js";

const HTML = `<html><head><meta name="description" content="Sobre aprovações" />
<meta name="updated_at" content="2026-12-02T07:33:00Z" /><meta name="locale" content="pt-br" /></head><body>
<nav>menu que não interessa</nav><main>
<div class="content"><h1 id="x">Comece com as aprova&ccedil;&otilde;es</h1></div>
<nav id="center-doc-outline"><h2>Neste artigo</h2></nav>
<div class="content"><p>Com aprovações no Power Automate você automatiza pedidos.</p>
<ul><li>Aprovar pedidos de férias.</li><li>Aprovar relatórios de despesa.</li></ul>
<h2 id="tipos">Tipos de aprovação</h2><p>Há aprovação <strong>sequencial</strong> e paralela.</p>
<table><tr><th>Tipo</th><th>Quem aprova</th></tr><tr><td>Todos</td><td>todos os
aprovadores</td></tr></table>
<img src="x.png" alt="Captura de tela inútil">
<script>alert(1)</script>
</div>
<!-- feedback section --><section>Esta página foi útil?</section></main></body></html>`;

test("lê o artigo do Learn: título, data, idioma e texto sem menu nem rodapé", () => {
    const p = paginaDoLearn(HTML, "https://learn.microsoft.com/pt-br/power-automate/get-started-approvals");
    assert.equal(p.titulo, "Comece com as aprovações");
    assert.equal(p.atualizado, "2026-12-02");
    assert.equal(p.idioma, "pt-br");
    assert.match(p.texto, /- Aprovar pedidos de férias\./);
    assert.match(p.texto, /## Tipos de aprovação \{#tipos\}/);
    assert.match(p.texto, /Todos \| todos os aprovadores/, "linha de tabela numa linha só");
    assert.doesNotMatch(p.texto, /menu que não|página foi útil|alert|Captura de tela/);
});

test("divide em pedaços com título, seção, link com âncora e licença", () => {
    const p = paginaDoLearn(HTML, "https://learn.microsoft.com/pt-br/power-automate/get-started-approvals");
    const ps = dividir(p, { fonte: "power-automate", licenca: "cc-by-4.0" });
    assert.ok(ps.length >= 1);
    const tipos = ps.find((x) => x.secao === "Tipos de aprovação");
    assert.ok(tipos, "seção vira pedaço próprio");
    assert.equal(tipos.url, "https://learn.microsoft.com/pt-br/power-automate/get-started-approvals#tipos");
    assert.equal(tipos.licenca, "cc-by-4.0");
    assert.equal(tipos.titulo, "Comece com as aprovações");
});

test("texto longo vira vários pedaços de tamanho limitado", () => {
    const frase = "O Copilot ajuda a resumir e-mails longos e reuniões. ";
    const texto = `## Resumo\n\n${Array.from({ length: 40 }, () => frase.repeat(4)).join("\n\n")}`;
    const ps = dividir({ url: "https://x/y", titulo: "T", texto });
    assert.ok(ps.length > 3);
    assert.ok(ps.every((p) => p.texto.length <= 1400));
    assert.ok(ps.every((p) => p.secao === "Resumo"));
});

test("markdown: tira cabeçalho, imagens e links", () => {
    const md = lerMarkdown("---\ntitle: Agentes\n---\n# Agentes\n\nVeja [o guia](x.md). ![img](a.png)\n\n## Criar\n\nPasso 1.");
    assert.equal(md.titulo, "Agentes");
    assert.match(md.texto, /Veja o guia\./);
    assert.doesNotMatch(md.texto, /img|\(x\.md\)/);
});

test("htmlParaTexto decodifica entidades", () => {
    assert.equal(htmlParaTexto("<p>a &amp; b &#233; &lt;c&gt;</p>"), "a & b é <c>");
});

test("sumário: filtra galhos e exclusões e fica na mesma seção do site", () => {
    const toc = {
        items: [
            { toc_title: "Visão Geral", children: [{ href: "flow-types" }, { href: "/power-platform/admin/x" }] },
            { toc_title: "Administração", children: [{ href: "admin-x" }] },
            { toc_title: "Introdução", children: [{ href: "getting-started#topo" }, { href: "developer/api" }] },
        ],
    };
    const fonte = { base: "https://learn.microsoft.com/pt-br/power-automate/", galhos: ["Visão Geral", "Introdução"], excluir: [/developer/] };
    assert.deepEqual(paginasDoSumario(toc, fonte), [
        "https://learn.microsoft.com/pt-br/power-automate/flow-types",
        "https://learn.microsoft.com/pt-br/power-automate/getting-started",
    ]);
});

test("só fontes com licença aberta ficam ligadas", () => {
    for (const f of FONTES.filter((x) => x.ativa)) assert.equal(f.licenca, "cc-by-4.0", f.id);
    assert.ok(FONTES.some((f) => !f.ativa && f.licenca === "termos-microsoft"), "as outras estão registradas, desligadas");
});

// ─── base: busca mista com um "modelo" de brinquedo (1 dimensão por tema) ──
const TEMAS = [/aprova|f[ée]rias/i, /excel|planilha/i, /teams|reuni/i, /agente|agent/i];
const vetorFalso = (t) => normalizar(TEMAS.map((re) => (re.test(t) ? 1 : 0.01)));
const embedderFalso = {
    nome: "falso",
    perguntas: async (ts) => ts.map(vetorFalso),
    documentos: async (ts) => ts.map(vetorFalso),
};
const PEDACOS = [
    { titulo: "Aprovações", secao: "Férias", url: "https://l/aprov#ferias", texto: "Fluxo para pedidos de férias com aprovação do gestor." },
    { titulo: "Aprovações", secao: "Despesas", url: "https://l/aprov#despesas", texto: "Aprovação de relatórios de despesa." },
    { titulo: "Aprovações", secao: "Paralelas", url: "https://l/aprov#paralelas", texto: "Aprovação paralela com vários aprovadores." },
    { titulo: "Excel", secao: "", url: "https://l/excel", texto: "Use o Copilot na planilha para achar tendências." },
    { titulo: "Teams", secao: "", url: "https://l/teams", texto: "Resumo inteligente da reunião no Teams." },
    { titulo: "Agentes", secao: "", url: "https://l/agentes", texto: "Crie um agente com conhecimento do SharePoint. XLOOKUP." },
];

async function baseDeTeste(embedder = embedderFalso) {
    const vs = await embedderFalso.documentos(PEDACOS.map((p) => `${p.titulo} ${p.texto}`));
    const M = new Float32Array(PEDACOS.length * 4);
    vs.forEach((v, i) => M.set(v, i * 4));
    return new BaseDeConhecimento({ pedacos: PEDACOS.map((p, i) => ({ ...p, id: String(i) })), vetores: M, dim: 4, info: { modelo: "falso" }, embedder });
}

test("busca mista acha pelo sentido e devolve a fonte", async () => {
    const base = await baseDeTeste();
    const r = await base.buscar("como peço férias pro meu chefe?", { limite: 3 });
    assert.equal(r[0].url, "https://l/aprov#ferias");
    assert.ok(r[0].nota > 0);
});

test("no máximo N trechos da mesma página (mais variedade)", async () => {
    const base = await baseDeTeste();
    const r = await base.buscar("aprovação", { limite: 5, porPagina: 2 });
    assert.equal(r.filter((p) => p.url.startsWith("https://l/aprov")).length, 2);
});

test("busca por palavras acha nome exato mesmo sem sentido parecido", async () => {
    const base = await baseDeTeste();
    const r = await base.buscar("XLOOKUP", { limite: 1, modo: "palavras" });
    assert.equal(r[0].url, "https://l/agentes");
});

test("modelo fora do ar: segue só com palavras, sem quebrar", async () => {
    const base = await baseDeTeste({ nome: "x", perguntas: async () => { throw new Error("caiu"); }, documentos: async () => [] });
    const r = await base.buscar("planilha excel", { limite: 2 });
    assert.equal(r[0].url, "https://l/excel");
    assert.ok(base.modeloForaAte > Date.now(), "não insiste a cada pergunta");
});

test("palavras: sem acento, sem palavras vazias, cortadas em 6 letras", () => {
    assert.deepEqual(palavras("Como faço a Aprovação das férias?"), ["aprova", "ferias"]);
});

// ─── ligação com o motor ─────────────────────────────────────────────────
test("agente com pasta própria: carrega src/agentes/<id>/config.json", async () => {
    const b = new PromptBuilder();
    assert.equal(await b.loadClient("especialista-m365"), true);
    assert.equal(b.getConfig().conhecimento.base, "m365");
    assert.match(await PromptBuilder.configPath("tisunami"), /config[\\/]clients[\\/]tisunami\.json$/);
    assert.doesNotMatch(await PromptBuilder.configPath("../x"), /agentes/, "nome estranho nunca vira caminho de pasta de agente");
});

test("prompt do agente leva os trechos da base com a fonte para citar", async () => {
    registrarBase("teste-m365", await baseDeTeste());
    const b = new PromptBuilder();
    await b.loadClient("especialista-m365");
    b.getConfig().conhecimento = { base: "teste-m365", trechos: 3, citarFonte: true };
    const selected = await b.selectSemantic("como peço férias?", new SemanticIndex({ embed: async (t) => t.map(() => [1]) }));
    assert.equal(selected.base.docs.length, 3);
    const prompt = b.buildAgentPrompt(new Date(), { query: "como peço férias?", selected });
    assert.match(prompt, /## BASE DE CONHECIMENTO/);
    assert.match(prompt, /Fonte: https:\/\/l\/aprov#ferias/);
    assert.match(prompt, /Segundo a documentação da Microsoft/);
    assert.match(prompt, /valor sob consulta/, "serviço sem preço não vira R$ 0,00");
});

test("robôs de negócio não mudam: sem base, sem seção nova", async () => {
    const b = new PromptBuilder();
    await b.loadClient("tisunami");
    const selected = await b.selectSemantic("vocês fazem chatbot?", new SemanticIndex({ embed: async (t) => t.map(() => [1]) }));
    assert.equal(selected.base, undefined);
    assert.doesNotMatch(b.buildAgentPrompt(new Date(), { query: "x", selected }), /BASE DE CONHECIMENTO/);
});

// ─── carrossel de assuntos e receitas ─────────────────────────────────────
const MAPA = new MapaDeAssuntos({
    areas: { RH: { nome: "RH", termos: ["rh", "ferias"] }, FIN: { nome: "Fin", termos: ["despesa", "reembolso"] }, TI: { nome: "TI", termos: ["ti"] } },
    apps: { PAU: { nome: "Power Automate", termos: ["aprova", "fluxo"] }, EXL: { nome: "Excel", termos: ["excel", "planilha"] } },
});

test("mapa de assuntos: acha área e aplicativo; termo curto só como palavra inteira", () => {
    assert.deepEqual(MAPA.codigos("Como aprovar as férias da equipe?"), ["RH", "PAU"]);
    assert.deepEqual(MAPA.codigos("Planilha de despesas no Excel"), ["FIN", "EXL"]);
    assert.deepEqual(MAPA.codigos("o time está ótimo"), [], "\"ti\" dentro de \"time\"/\"ótimo\" não conta");
    assert.deepEqual(MAPA.codigos("a TI liberou"), ["TI"]);
});

test("gaveta grande: procura só nela; gaveta pequena: procura em tudo", async () => {
    const base = await baseDeTeste();
    base.pedacos.forEach((p, i) => (p.assuntos = i < 3 ? ["RH", "PAU"] : ["EXL"]));
    base.porAssunto = new Map([["RH", [0, 1, 2]], ["PAU", [0, 1, 2]], ["EXL", [3, 4, 5]]]);
    assert.deepEqual([...base.gavetas(["RH", "PAU"])], [[0, 2], [1, 2], [2, 2]], "área + app acerta 2");
    // limite 1 → gaveta precisa de 30 itens para fechar; aqui é pequena: busca em tudo
    const r = await base.buscar("planilha excel", { limite: 1, assuntos: ["RH"] });
    assert.equal(r[0].url, "https://l/excel");
});

test("receita: lê código, área, apps, links e passos", () => {
    const [r] = lerReceitas(`# Título do arquivo

## VEN-OUT-01 | Proposta por e-mail
area: VEN | apps: OUT, CPC | licenca: Microsoft 365 Copilot | verificado: pendente
leia: https://l/a
origem: https://blog/x

Quando usar: sempre.
1. Abra o Outlook.
`);
    assert.equal(r.codigo, "VEN-OUT-01");
    assert.deepEqual(r.assuntos, ["VEN", "OUT", "CPC"]);
    assert.deepEqual(r.leia, ["https://l/a"]);
    assert.deepEqual(r.origem, ["https://blog/x"]);
    assert.equal(r.licencaUsuario, "Microsoft 365 Copilot");
    assert.equal(r.texto, "Quando usar: sempre.\n1. Abra o Outlook.");
    assert.equal(proximoCodigo(["VEN-OUT-01", "VEN-OUT-07", "ESC-OUT-09"], "VEN", "OUT"), "VEN-OUT-08");
});

test("prompt enxuto: receita que bate vai primeiro, documentação curta e sem repetir o link", async () => {
    const receita = lerReceitas(`## RH-PAU-01 | Férias aprovadas pelo gestor
area: RH | apps: PAU | licenca: Power Automate
leia: https://l/aprov#ferias

Passo 1: crie o fluxo.
`)[0];
    const vs = await embedderFalso.documentos(["Férias aprovadas pelo gestor crie o fluxo"]);
    registrarBase("teste-receitas", new BaseDeConhecimento({ pedacos: [receita], vetores: new Float32Array(vs[0]), dim: 4, info: { modelo: "falso" }, embedder: { ...embedderFalso, perguntas: async () => vs } }));
    registrarBase("teste-m365", await baseDeTeste());
    const b = new PromptBuilder();
    await b.loadClient("especialista-m365");
    b.getConfig().conhecimento = { base: "teste-m365", receitas: "teste-receitas", trechos: 6, citarFonte: true };
    const selected = await b.selectSemantic("como peço férias?", new SemanticIndex({ embed: async (t) => t.map(() => [1]) }));
    assert.equal(selected.base.receitas[0].codigo, "RH-PAU-01");
    assert.ok(selected.base.docs.length <= 3, "com receita, no máximo 3 trechos de apoio");
    assert.ok(!selected.base.docs.some((d) => d.url.startsWith("https://l/aprov")), "não repete a página que a receita já indica");
    const prompt = b.buildAgentPrompt(new Date(), { query: "como peço férias?", selected });
    assert.ok(prompt.indexOf("## RECEITAS DA CASA") < prompt.indexOf("## BASE DE CONHECIMENTO"));
    assert.match(prompt, /Para ler mais: https:\/\/l\/aprov#ferias/);
    assert.doesNotMatch(prompt, /blog/, "origem da dica não vai para o cliente");
});

// ─── colheita ─────────────────────────────────────────────────────────────
test("colheita: lê feed RSS e Atom (título, link, data, texto completo)", () => {
    const rss = `<rss><channel><title>Blog</title><item><title><![CDATA[Dica &amp; truque]]></title><link>https://b/1</link><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;resumo&lt;/p&gt;</description><content:encoded><![CDATA[<p>texto todo</p>]]></content:encoded></item></channel></rss>`;
    const [i] = lerFeed(rss);
    assert.equal(i.titulo, "Dica & truque");
    assert.equal(i.link, "https://b/1");
    assert.equal(i.data.toISOString().slice(0, 10), "2026-12-01");
    assert.equal(i.html, "<p>texto todo</p>");
    const atom = `<feed><entry><title>A</title><link rel="alternate" href="https://a/2"/><updated>2026-11-30T00:00:00Z</updated><summary>s</summary></entry></feed>`;
    assert.equal(lerFeed(atom)[0].link, "https://a/2");
});

test("colheita: respeita robots.txt e o pedido de não usar IA", () => {
    const r = regrasDoRobots("User-agent: *\nDisallow: /privado/\nAllow: /privado/aberto\n\nUser-agent: GPTBot\nDisallow: /tmp");
    assert.equal(r.permite("/blog/dica"), true);
    assert.equal(r.permite("/privado/x"), false);
    assert.equal(r.permite("/privado/aberto/y"), true, "regra mais longa vence");
    assert.equal(r.bloqueiaIA, false);
    assert.equal(regrasDoRobots("User-agent: *\nContent-Signal: search=yes, ai-train=no\nAllow: /").bloqueiaIA, true);
    assert.equal(regrasDoRobots("User-agent: *\nAllow: /\n\nUser-agent: ClaudeBot\nDisallow: /").bloqueiaIA, true);
    assert.equal(regrasDoRobots("").permite("/qualquer"), true);
});

test("colheita: dica vira receita no formato da biblioteca", () => {
    const md = receitaParaMarkdown(
        { area: "ESC", apps: ["OUT", "CPC"], titulo: "Resumo  do dia", quando_usar: "manhã", passos: ["1. Abra o Outlook", "Peça o resumo"], pedido_pronto: "\"Resuma\"", cuidado: "", licenca: "Microsoft 365 Copilot" },
        "ESC-OUT-02",
        "https://blog/x"
    );
    const [r] = lerReceitas(md);
    assert.equal(r.codigo, "ESC-OUT-02");
    assert.equal(r.titulo, "Resumo do dia");
    assert.deepEqual(r.origem, ["https://blog/x"]);
    assert.match(r.verificado, /pendente/);
    assert.match(r.texto, /1\. Abra o Outlook\n2\. Peça o resumo\nPedido pronto: "Resuma"/);
    assert.doesNotMatch(r.texto, /Cuidado/);
});

test("colheita: artigo inteiro escapado no resumo (Tech Community) vira o texto", () => {
    const corpo = "&lt;P&gt;" + "Dica de Excel com passos. ".repeat(80) + "&lt;/P&gt;";
    const [i] = lerFeed(`<rss><channel><item><title>T</title><link>https://tc/1</link><description>${corpo}</description></item></channel></rss>`);
    assert.match(i.html, /^<P>Dica de Excel/);
    assert.doesNotMatch(i.resumo, /<P>/);
});

test("fórum: acha o feed da conversa inteira (pergunta + respostas) pelo número #M do link", () => {
    const f = { board: "Microsoft365Copilot" };
    assert.equal(
        feedDaConversa(f, "https://techcommunity.microsoft.com/t5/microsoft-365-copilot/x/m-p/4578390#M7054"),
        "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/message?board.id=Microsoft365Copilot&message.id=7054"
    );
    assert.equal(feedDaConversa({}, "https://x/#M1"), null, "fonte sem board: lê a página");
});

test("verificação: receita vira dica, volta corrigida no mesmo lugar e a descartada sai do arquivo", async () => {
    const md = receitaParaMarkdown({ area: "ESC", apps: ["OUT"], titulo: "A", quando_usar: "sempre", passos: ["um", "dois"], pedido_pronto: "", cuidado: "c", licenca: "L" }, "ESC-OUT-01") +
        "\n" + receitaParaMarkdown({ area: "ESC", apps: ["OUT"], titulo: "B", quando_usar: "x", passos: ["p"], pedido_pronto: "", cuidado: "", licenca: "" }, "ESC-OUT-02");
    const [a, b] = lerReceitas(md);
    assert.equal(verificada(a), false);
    assert.deepEqual(receitaParaDica(a).passos, ["1. um", "2. dois"]);
    assert.equal(receitaParaDica(a).cuidado, "c");
    const arq = pathMod.join(await fsp.mkdtemp(pathMod.join(os.tmpdir(), "rec-")), "r.md");
    await fsp.writeFile(arq, "# cabeçalho\n\n" + md);
    const nova = receitaParaMarkdown({ ...receitaParaDica(a), titulo: "A corrigida" }, "ESC-OUT-01", { tema: "ESC-email", leia: ["https://support.microsoft.com/pt-br/x"], verificado: "ia 2026-12-05 (alta)" });
    await substituirReceita(arq, "ESC-OUT-01", nova);
    await substituirReceita(arq, "ESC-OUT-02", null);
    const depois = lerReceitas(await fsp.readFile(arq, "utf8"));
    assert.equal(depois.length, 1);
    assert.equal(depois[0].titulo, "A corrigida");
    assert.equal(depois[0].tema, "ESC-email");
    assert.equal(verificada(depois[0]), true);
    assert.match(await fsp.readFile(arq, "utf8"), /^# cabeçalho/);
    assert.equal(b.codigo, "ESC-OUT-02");
});

test("compêndio: a mesma pergunta soma vezes; com receita fica respondida", async () => {
    const c = new Compendio([]);
    await c.anotar({ pergunta: "Como vejo quanto de IA ainda posso usar?", area: "TI", origem: "https://f/1" });
    const p = await c.anotar({ pergunta: "como vejo quanto de IA ainda posso usar?", area: "TI", origem: "https://f/2", receita: "TI-CPC-01" });
    await c.anotar({ pergunta: "Como fixar um plano no Teams?", area: "ESC" });
    assert.equal(c.itens.length, 2);
    assert.equal(p.vezes, 2);
    assert.deepEqual(p.origens, ["https://f/1", "https://f/2"]);
    assert.equal(p.situacao, "respondida");
    assert.deepEqual(c.abertas().map((i) => i.pergunta), ["Como fixar um plano no Teams?"]);
});

test("mapa de temas: todo tema tem área e aplicativos que existem no mapa de assuntos", async () => {
    const temas = JSON.parse(await fsp.readFile("src/agentes/especialista-m365/temas.json", "utf8"));
    const ass = JSON.parse(await fsp.readFile("src/agentes/especialista-m365/assuntos.json", "utf8"));
    let conformidade = 0;
    for (const [area, a] of Object.entries(temas.areas)) {
        assert.ok(ass.areas[area], `área ${area} no mapa de assuntos`);
        for (const t of a.temas) {
            assert.ok(t.id.startsWith(area + "-"), t.id);
            for (const app of t.apps) assert.ok(ass.apps[app], `${t.id}: app ${app}`);
            if (t.conformidade) conformidade++;
        }
    }
    assert.ok(conformidade >= 20, "compliance coberto em todas as áreas");
});

test("API paga travada: sem PERMITIR_API_PAGA=1 os scripts de IA param com aviso", async () => {
    const { exigirApiPaga, MODELO_BARATO } = await import("../scripts/conhecimento/api-paga.js");
    const antes = process.env.PERMITIR_API_PAGA;
    delete process.env.PERMITIR_API_PAGA;
    assert.throws(() => exigirApiPaga("teste"), /API PAGA/);
    process.env.PERMITIR_API_PAGA = "1";
    assert.doesNotThrow(() => exigirApiPaga("teste"));
    if (antes === undefined) delete process.env.PERMITIR_API_PAGA;
    else process.env.PERMITIR_API_PAGA = antes;
    assert.equal(MODELO_BARATO, "claude-haiku-5-5");
});
