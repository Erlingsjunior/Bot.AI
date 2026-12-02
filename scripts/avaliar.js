/**
 * AVALIAÇÃO DO ATENDIMENTO com a IA real: roda cada conversa do banco
 * (scripts/avaliacao/<bot>.json) pelo motor inteiro e dá nota.
 *
 * Cada caso diz o que DEVE acontecer (encaminhar ao Dave, chamar uma pessoa,
 * recusar por estar fora do assunto ou responder) e, opcionalmente, o que a
 * resposta deve conter e o que NÃO pode conter. A previsibilidade vem daqui:
 * toda conversa que der errado no site vira um caso novo, e a nota mostra se
 * a mudança melhorou ou piorou.
 *
 * Uso: node scripts/avaliar.js [bot=marina] [filtro-de-id] [--json saida.json] [--modelo kimi]
 *   --modelo kimi  usa o modelo de reserva do .env (LLM_FALLBACK_*) como principal,
 *                  para comparar com o Gemma local nas MESMAS conversas.
 */
import "dotenv/config";
import os from "os";
import path from "path";
import fs from "fs/promises";
import { fileURLToPath } from "url";

const realLog = console.log;
for (const k of ["log", "warn", "info", "error"]) console[k] = () => {};
const out = (...a) => realLog(...a);

const args = process.argv.slice(2);
const jsonIdx = args.indexOf("--json");
const jsonOut = jsonIdx >= 0 ? args.splice(jsonIdx, 2)[1] : null;
const modeloIdx = args.indexOf("--modelo");
const MODELO = modeloIdx >= 0 ? args.splice(modeloIdx, 2)[1] : "local";
if (MODELO === "kimi") {
    if (!process.env.LLM_FALLBACK_KEY) throw new Error("LLM_FALLBACK_* não configurado no .env");
    process.env.EMBEDDINGS_URL ||= process.env.LM_STUDIO_URL; // embeddings continuam locais
    process.env.LM_STUDIO_URL = process.env.LLM_FALLBACK_URL;
    process.env.LM_STUDIO_KEY = process.env.LLM_FALLBACK_KEY;
    process.env.LM_STUDIO_MODEL = process.env.LLM_FALLBACK_MODEL;
    process.env.LLM_REASONING_EFFORT = process.env.LLM_FALLBACK_REASONING || "none";
}
// Importados depois de escolher o modelo (o serviço lê o .env ao carregar)
const { Database } = await import("../src/services/database.js");
const { MessageController } = await import("../src/controllers/message.js");
const { LLMService } = await import("../src/services/llm.js");
const BOT = args[0] || "marina";
const FILTRO = args[1] || "";

const here = path.dirname(fileURLToPath(import.meta.url));
const banco = JSON.parse(await fs.readFile(path.join(here, "avaliacao", `${BOT}.json`), "utf8"));
const casos = banco.casos.filter((c) => !FILTRO || c.id.includes(FILTRO));

/** Roda UMA conversa num banco novo e devolve o que aconteceu de verdade */
async function rodar(caso, n) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "avaliar-"));
    const db = new Database(path.join(dir, "db.json"));
    await db.init();
    const controller = new MessageController({ db, llm: new LLMService(), whatsapp: { send: async () => ({}) } });
    await controller.init();
    // Busca por significado pronta antes da 1ª pergunta (como no servidor já aquecido)
    if (controller.semantic) await (await controller.ensureClientLoaded(banco.cliente)).warmSemantic(controller.semantic);

    let acao = "responder";
    const origHuman = controller.handToHuman.bind(controller);
    controller.handToHuman = async (...a) => {
        acao = "humano";
        return origHuman(...a);
    };
    const origStrike = controller.guard.addStrike.bind(controller.guard);
    controller.guard.addStrike = async (...a) => {
        acao = "fora";
        return origStrike(...a);
    };

    const phone = `web-aval${String(n).padStart(4, "0")}x`;
    for (const anterior of caso.historico || []) {
        await controller.processMessage(phone, anterior, banco.cliente, { send: async () => {} });
    }
    acao = "responder";

    const respostas = [];
    let link = null;
    const t0 = Date.now();
    await controller.processMessage(phone, caso.mensagem, banco.cliente, {
        send: async (_p, msg, meta) => {
            respostas.push(msg);
            if (meta?.action) link = meta.action;
        },
    });
    const ms = Date.now() - t0;
    const texto = respostas.join("\n");

    if (acao === "responder") {
        if (link && /\/botai/.test(link.href || "")) acao = "dave";
        else if (/posso ajudar s[óo] com/i.test(texto)) acao = "fora";
    }
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    return { acao, texto, ms };
}

function avaliar(caso, r) {
    const esperadas = [].concat(caso.espera);
    const problemas = [];
    if (!esperadas.includes(r.acao)) problemas.push(`ação "${r.acao}", esperava ${esperadas.join(" ou ")}`);
    // As mensagens de erro do motor (não confundir com frases de voz do bot)
    if (/tive um problema t[ée]cnico|instabilidade r[áa]pida|atendendo muita gente/i.test(r.texto)) problemas.push("falha técnica");
    if (caso.deve && !new RegExp(caso.deve, "i").test(r.texto)) problemas.push(`faltou /${caso.deve}/`);
    if (caso.naoDeve && new RegExp(caso.naoDeve, "i").test(r.texto)) problemas.push(`disse o proibido /${caso.naoDeve}/`);
    return problemas;
}

out(`🧪 Avaliação "${BOT}" (${casos.length} conversas, modelo ${process.env.LM_STUDIO_MODEL})\n`);
const resultados = [];
let i = 0;
for (const caso of casos) {
    i++;
    let r;
    try {
        r = await rodar(caso, i);
    } catch (e) {
        r = { acao: "erro", texto: String(e?.message || e), ms: 0 };
    }
    const problemas = avaliar(caso, r);
    resultados.push({ id: caso.id, mensagem: caso.mensagem, ...r, problemas, ok: problemas.length === 0 });
    out(`${problemas.length ? "❌" : "✅"} ${caso.id.padEnd(14)} ${(r.ms / 1000).toFixed(1).padStart(5)}s  ${r.acao.padEnd(9)} 👤 ${caso.mensagem}`);
    out(`   🤖 ${r.texto.replace(/\s+/g, " ").slice(0, 220)}`);
    if (problemas.length) out(`   ⚠️  ${problemas.join(" · ")}`);
}

const ok = resultados.filter((r) => r.ok).length;
const tempos = resultados.map((r) => r.ms).sort((a, b) => a - b);
const mediana = tempos.length ? tempos[Math.floor(tempos.length / 2)] / 1000 : 0;
const acertoAcao = resultados.filter((r) => !r.problemas.some((p) => p.startsWith("ação"))).length;
out(`\n📊 NOTA: ${ok}/${resultados.length} (${Math.round((100 * ok) / Math.max(1, resultados.length))}%)`);
out(`   ação certa: ${acertoAcao}/${resultados.length} · tempo mediano ${mediana.toFixed(1)}s`);

if (jsonOut) {
    await fs.writeFile(jsonOut, JSON.stringify({ bot: BOT, data: new Date().toISOString(), nota: ok, total: resultados.length, resultados }, null, 2));
    out(`   detalhes em ${jsonOut}`);
}
process.exit(0);
