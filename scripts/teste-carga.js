/**
 * TESTE DE CARGA com a IA real: N pessoas conversando ao mesmo tempo.
 * Mede quanto cada resposta demora (mediana, p95, máximo), quantas falharam
 * e como a fila se comportou.
 *
 * Uso: node scripts/teste-carga.js [pessoas=20] [mensagens=3] [cliente=tisunami]
 */
import "dotenv/config";
import os from "os";
import path from "path";
import fs from "fs/promises";
import { Database } from "../src/services/database.js";
import { MessageController } from "../src/controllers/message.js";
import { LLMService } from "../src/services/llm.js";
import { llmQueue } from "../src/services/llm-queue.js";

const realLog = console.log;
for (const k of ["log", "warn", "info"]) console[k] = () => {};
console.error = (...a) => realLog("   [erro]", String(a[0]).slice(0, 120));
const out = (...a) => realLog(...a);

const PESSOAS = Number(process.argv[2] || 20);
const MENSAGENS = Number(process.argv[3] || 3);
const CLIENTE = process.argv[4] || "tisunami";

const ROTEIROS = [
    ["oi", "vocês fazem aplicativo?", "quanto custa?"],
    ["bom dia, o que a t.i.sunami faz?", "vocês fazem design system?", "como começo um projeto?"],
    ["vocês fazem chatbot?", "e para empresa grande?", "quanto custa o botaí?"],
    ["o que é o karmika?", "e a tagged?", "vocês fazem jogos sob encomenda?"],
    ["quero um sistema de gestão", "quanto tempo leva?", "dá para marcar uma conversa?"],
    ["vocês usam ia no código?", "a ia escreve tudo sozinha?", "legal, obrigado"],
];

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "carga-"));
const db = new Database(path.join(dir, "db.json"));
await db.init();
const controller = new MessageController({ db, llm: new LLMService(), whatsapp: { send: async () => ({}) } });
await controller.init();

const tempos = [];
let falhas = 0;
let educadas = 0;
const exemplos = [];

async function pessoa(i) {
    const roteiro = ROTEIROS[i % ROTEIROS.length];
    await new Promise((r) => setTimeout(r, Math.random() * 3000)); // chegam espalhadas em 3 s
    for (let m = 0; m < MENSAGENS; m++) {
        const texto = roteiro[m % roteiro.length];
        const t0 = Date.now();
        const respostas = [];
        await controller.processMessage(`web-carga${String(i).padStart(4, "0")}x`, texto, CLIENTE, {
            send: async (_p, msg) => respostas.push(msg),
        });
        const ms = Date.now() - t0;
        tempos.push(ms);
        const r = respostas.join(" ");
        if (/instabilidade|problema técnico/i.test(r)) falhas++;
        if (/atendendo muita gente/i.test(r)) educadas++;
        if (exemplos.length < 4 && i % 5 === 0) exemplos.push(`👤 ${texto}\n   🤖 ${r.replace(/\s+/g, " ").slice(0, 140)} (${(ms / 1000).toFixed(1)}s)`);
        await new Promise((r) => setTimeout(r, 1000 + Math.random() * 2000)); // pessoa lendo/digitando
    }
}

out(`🌊 Teste de carga: ${PESSOAS} pessoas × ${MENSAGENS} mensagens no bot "${CLIENTE}"\n`);
const inicio = Date.now();
await Promise.all(Array.from({ length: PESSOAS }, (_, i) => pessoa(i)));
const total = (Date.now() - inicio) / 1000;

tempos.sort((a, b) => a - b);
const p = (q) => (tempos[Math.min(tempos.length - 1, Math.floor(q * tempos.length))] / 1000).toFixed(1);
out(exemplos.join("\n"));
out(`\n📊 RESULTADO (${tempos.length} respostas em ${total.toFixed(0)}s)`);
out(`   tempo por resposta: mediana ${p(0.5)}s · p95 ${p(0.95)}s · máximo ${p(0.999)}s`);
out(`   falhas: ${falhas} · "estou atendendo muita gente": ${educadas}`);
out(`   vazão: ${(tempos.length / (total / 60)).toFixed(1)} respostas por minuto`);
out(`   fila: ${JSON.stringify(llmQueue.snapshot())}`);
