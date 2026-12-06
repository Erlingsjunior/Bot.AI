#!/usr/bin/env node
/**
 * PLACAR DA BUSCA: quantas das perguntas reais a busca acerta.
 *
 *   node scripts/conhecimento/avaliar.js                          # base m365
 *   node scripts/conhecimento/avaliar.js --bases m365,m365-nvidia,m365-lmstudio --k 5
 *
 * Para cada pergunta (src/agentes/especialista-m365/prova/perguntas.json):
 *   - "existe na base?": algum pedaço da base inteira tem os termos esperados
 *     (um de cada grupo)? Se não existe, nenhuma busca pode acertar — é falta
 *     de conteúdo, não defeito da busca.
 *   - "a busca achou?": algum dos k primeiros trechos devolvidos tem os termos.
 * Mede as três buscas: misto (padrão), só significado e só palavras.
 * O relatório completo vai para reports/especialista-m365/ (fora do Git).
 */
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { exigirApiPaga, MODELO_BARATO } from "./api-paga.js";
import { BaseDeConhecimento, textoDoPedaco } from "../../src/services/conhecimento/base.js";

function arg(nome, padrao) {
    const i = process.argv.indexOf(`--${nome}`);
    return i > 0 ? process.argv[i + 1] : padrao;
}
const bases = arg("bases", "m365").split(",");
const K = Number(arg("k", 5));
const ARQ_PERGUNTAS = arg("perguntas", "src/agentes/especialista-m365/prova/perguntas.json");

const semAcento = (t) => String(t).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** o trecho tem pelo menos um termo de cada grupo (termo = começo de palavra) */
export function responde(texto, grupos) {
    const t = " " + semAcento(texto).replace(/[^a-z0-9-]+/g, " ") + " ";
    return grupos.every((g) => g.some((termo) => t.includes(" " + semAcento(termo).trim().replace(/[^a-z0-9-]+/g, " "))));
}

// ─── juiz (IA): os trechos respondem mesmo? ─────────────────────────────
// --juiz liga a avaliação pela IA (Claude). Chave: ANTHROPIC_API_KEY do .env.
const usarJuiz = process.argv.includes("--juiz");
// ⛔ juiz usa a API PAGA: só com PERMITIR_API_PAGA=1, e no modelo mais barato por padrão
const MODELO_JUIZ = process.env.JUIZ_MODELO || MODELO_BARATO;
if (usarJuiz) {
    try {
        exigirApiPaga("O juiz do placar (--juiz)");
    } catch (e) {
        console.error(`${e.message}\n   Sem o juiz, rode sem --juiz: o placar usa só a busca local.`);
        process.exit(1);
    }
}
let clienteJuiz = null;

const ESQUEMA_JUIZ = {
    type: "object",
    properties: {
        nota: { type: "string", enum: ["sim", "parcial", "nao"] },
        motivo: { type: "string" },
    },
    required: ["nota", "motivo"],
    additionalProperties: false,
};

/** "sim" = dá para responder bem só com estes trechos; "parcial" = ajuda mas falta algo; "nao" = não ajuda */
async function julgar(q, trechos) {
    if (!clienteJuiz) {
        const { default: Anthropic } = await import("@anthropic-ai/sdk");
        clienteJuiz = new Anthropic({ maxRetries: 3 });
    }
    const material = trechos
        .map((p, i) => `[${i + 1}] ${p.titulo}${p.secao ? " — " + p.secao : ""}\n${p.texto}`)
        .join("\n\n");
    const r = await clienteJuiz.messages.create({
        model: MODELO_JUIZ,
        max_tokens: 2000,
        output_config: { effort: "low", format: { type: "json_schema", schema: ESQUEMA_JUIZ } },
        system:
            "Você avalia uma busca de documentos. Diga se os TRECHOS abaixo trazem informação suficiente para um especialista responder bem à PERGUNTA de um colaborador, cobrindo o essencial do que a boa resposta deve ter. " +
            'Responda "sim" (dá para responder bem só com eles), "parcial" (ajuda em parte; falta o principal ou é genérico) ou "nao" (não ajuda). Motivo em uma frase, em português.',
        messages: [
            {
                role: "user",
                content: `PERGUNTA: ${q.pergunta}\nA BOA RESPOSTA DEVE TER: ${q.deve_ter}\n\nTRECHOS:\n${material || "(nenhum)"}`,
            },
        ],
    });
    if (r.stop_reason === "refusal") return { nota: "nao", motivo: "juiz recusou" };
    const texto = r.content.find((b) => b.type === "text")?.text || "{}";
    return JSON.parse(texto);
}

async function avaliarBase(nome, perguntas) {
    const base = await BaseDeConhecimento.abrir(nome);
    const textos = base.pedacos.map(textoDoPedaco);
    const linhas = [];
    const tempos = [];
    for (const q of perguntas) {
        const existe = textos.some((t) => responde(t, q.achar));
        const r = { id: q.id, area: q.area, pergunta: q.pergunta, existe };
        for (const modo of ["misto", "vetor", "palavras"]) {
            const t0 = performance.now();
            const todos = await base.buscar(q.pergunta, { limite: Math.max(K, 10), modo });
            const achados = todos.slice(0, K);
            if (modo === "misto") tempos.push(performance.now() - t0);
            const pos = achados.findIndex((p) => responde(textoDoPedaco(p), q.achar));
            r.achados = { ...(r.achados || {}), [modo]: todos };
            r[modo] = pos >= 0 ? pos + 1 : 0;
            if (modo === "misto") r.top = achados.slice(0, 3).map((p) => `${p.titulo}${p.secao ? " › " + p.secao : ""} (${p.url})`);
        }
        linhas.push(r);
    }
    tempos.sort((a, b) => a - b);
    return { nome, modelo: base.info.modelo, pedacos: base.tamanho, linhas, tempoMedioMs: tempos[tempos.length >> 1] };
}

function resumo(res) {
    const tot = res.linhas.length;
    const existe = res.linhas.filter((l) => l.existe);
    const conta = (modo, lista = res.linhas) => lista.filter((l) => l[modo] > 0).length;
    const mrr = (modo) => res.linhas.reduce((s, l) => s + (l[modo] ? 1 / l[modo] : 0), 0) / tot;
    return {
        tot,
        existe: existe.length,
        misto: conta("misto"),
        vetor: conta("vetor"),
        palavras: conta("palavras"),
        mrr: mrr("misto"),
        mistoNasQueExistem: conta("misto", existe),
    };
}

/** Juiz em paralelo, poucas chamadas por vez */
async function emLotes(tarefas, n = 4) {
    const out = [];
    for (let i = 0; i < tarefas.length; i += n) out.push(...(await Promise.all(tarefas.slice(i, i + n).map((t) => t()))));
    return out;
}

async function rodarJuiz(perguntas, resultados) {
    console.log(`⚖️  Juiz (${MODELO_JUIZ}) avaliando...`);
    const tarefas = [];
    perguntas.forEach((q, i) => {
        // "a base tem material?": junta os 10 primeiros de todas as buscas, de todas as bases
        const pool = new Map();
        for (const r of resultados)
            for (const modo of ["misto", "vetor", "palavras"])
                for (const p of r.linhas[i].achados[modo]) pool.set(p.id, p);
        const linhaPrincipal = resultados[0].linhas[i];
        tarefas.push(async () => (linhaPrincipal.juizBase = await julgar(q, [...pool.values()].slice(0, 30))));
        for (const r of resultados)
            for (const modo of ["misto", "vetor"])
                tarefas.push(async () => (r.linhas[i]["juiz_" + modo] = await julgar(q, r.linhas[i].achados[modo].slice(0, K))));
    });
    await emLotes(tarefas);
}

const pontos = (j) => (j?.nota === "sim" ? 1 : j?.nota === "parcial" ? 0.5 : 0);

async function main() {
    const { perguntas } = JSON.parse(await fs.readFile(ARQ_PERGUNTAS, "utf8"));
    const resultados = [];
    for (const b of bases) {
        try {
            resultados.push(await avaliarBase(b, perguntas));
        } catch (e) {
            console.warn(`⚠️  base ${b}: ${e.message}`);
        }
    }

    if (usarJuiz && resultados.length) await rodarJuiz(perguntas, resultados);

    let md = `# Placar da busca — Especialista M365 (${new Date().toISOString().slice(0, 16).replace("T", " ")})\n\n`;
    md += `Acerto = algum dos ${K} primeiros trechos tem os termos esperados da pergunta.\n\n`;
    md += `| base | modelo | pedaços | existe na base | misto | só significado | só palavras | acerto onde existe | posição média (MRR) | tempo/busca |\n|---|---|---|---|---|---|---|---|---|---|\n`;
    for (const r of resultados) {
        const s = resumo(r);
        md += `| ${r.nome} | ${r.modelo} | ${r.pedacos} | ${s.existe}/${s.tot} | ${s.misto}/${s.tot} | ${s.vetor}/${s.tot} | ${s.palavras}/${s.tot} | ${s.mistoNasQueExistem}/${s.existe} | ${s.mrr.toFixed(2)} | ${r.tempoMedioMs.toFixed(0)} ms |\n`;
    }

    if (usarJuiz) {
        const tot = perguntas.length;
        const base0 = resultados[0].linhas;
        const temMaterial = base0.filter((l) => l.juizBase?.nota !== "nao");
        md += `
## Avaliação pela IA (juiz: ${MODELO_JUIZ}) — os ${K} primeiros trechos dão para responder bem?

`;
        md += `A base tem material (juntando tudo que as buscas acharam): sim ${base0.filter((l) => l.juizBase?.nota === "sim").length}, parcial ${base0.filter((l) => l.juizBase?.nota === "parcial").length}, não ${base0.filter((l) => l.juizBase?.nota === "nao").length} (de ${tot}).

`;
        md += `| base | modelo | busca | sim | parcial | não | pontos (sim=1, parcial=½) | pontos onde a base tem material |
|---|---|---|---|---|---|---|---|
`;
        for (const r of resultados)
            for (const modo of ["misto", "vetor"]) {
                const js = r.linhas.map((l) => l["juiz_" + modo]);
                const nas = r.linhas.filter((l, i) => base0[i].juizBase?.nota !== "nao").map((l) => pontos(l["juiz_" + modo]));
                md += `| ${r.nome} | ${r.modelo} | ${modo === "misto" ? "misto" : "só significado"} | ${js.filter((j) => j?.nota === "sim").length} | ${js.filter((j) => j?.nota === "parcial").length} | ${js.filter((j) => j?.nota === "nao").length} | ${js.reduce((a, j) => a + pontos(j), 0)}/${tot} | ${nas.reduce((a, b) => a + b, 0)}/${temMaterial.length} |
`;
            }
    }

    const principal = resultados[0];
    if (principal) {
        const J = usarJuiz ? " juiz: base tem material | juiz: busca (pontos) |" : "";
        md += `\n## Por área (base ${principal.nome}, busca mista)\n\n| área | termos existem | busca achou os termos |${J}\n|---|---|---|${usarJuiz ? "---|---|" : ""}\n`;
        const areas = [...new Set(principal.linhas.map((l) => l.area))];
        for (const a of areas) {
            const ls = principal.linhas.filter((l) => l.area === a);
            const j = usarJuiz
                ? ` ${ls.filter((l) => l.juizBase?.nota !== "nao").length}/${ls.length} | ${ls.reduce((s, l) => s + pontos(l.juiz_misto), 0)}/${ls.length} |`
                : "";
            md += `| ${a} | ${ls.filter((l) => l.existe).length}/${ls.length} | ${ls.filter((l) => l.misto).length}/${ls.length} |${j}\n`;
        }
        md += `\n## Pergunta a pergunta (base ${principal.nome})\n\n`;
        for (const l of principal.linhas) {
            const marca = l.misto ? `✅ (${l.misto}º)` : l.existe ? "❌ existe mas não achou" : "➖ não existe na base";
            const juiz = l.juiz_misto ? ` · juiz: **${l.juiz_misto.nota}** (${l.juiz_misto.motivo}) · base tem material: ${l.juizBase?.nota}` : "";
            md += `- **${l.id}** ${marca}${juiz} — ${l.pergunta}\n${l.top.map((t) => `  - ${t}`).join("\n")}\n`;
        }
    }

    const dir = path.join(process.cwd(), "reports", "especialista-m365");
    await fs.mkdir(dir, { recursive: true });
    const arq = path.join(dir, `placar-${new Date().toISOString().slice(0, 10)}.md`);
    await fs.writeFile(arq, md);
    console.log(md.split("\n## Pergunta a pergunta")[0]);
    console.log(`\n📄 Relatório completo: ${arq}`);
}

main().catch((e) => {
    console.error("❌", e.message);
    process.exit(1);
});
