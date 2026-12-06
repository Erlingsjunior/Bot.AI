/*
 * Vigia do motor: liga o motor (src/server.js) e cuida dele.
 *   npm run vigia
 *
 * - Se o motor cair, liga de novo sozinho (espera 2 s, 4 s, 8 s... até 1 min).
 * - De minuto em minuto pergunta "/health" ao motor (não gasta IA). Se ele
 *   ficar travado 3 vezes seguidas, o vigia desliga e liga de novo.
 * - Toda queda e toda volta viram aviso no diário (o "npm run monitor" mostra
 *   em vermelho, com alerta sonoro). Quando o canal do Tagged existir, é só
 *   ligá-lo em avisarDono() abaixo.
 * - O que o motor escreve na tela vai também para data/motor.log.
 *
 * Para ligar junto com o Windows: scripts/ligar-com-o-windows.ps1
 */
import "dotenv/config";
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PASTA_DADOS = path.join(RAIZ, "data");
const LOG = path.join(PASTA_DADOS, "motor.log");
const DIARIO = path.join(PASTA_DADOS, "chat-ao-vivo.jsonl");
const PORTA = process.env.PORT || 3001;

const ESPERA_MIN_MS = 2000;
const ESPERA_MAX_MS = 60000;
const ESTAVEL_MS = 5 * 60 * 1000; // no ar por 5 min = voltou ao normal, zera a espera
const CHECAGEM_MS = 60 * 1000;
const FALHAS_PARA_REINICIAR = 3;
const LOG_MAX_BYTES = 10 * 1024 * 1024;

/** Quanto esperar antes de ligar de novo: dobra a cada queda seguida, até 1 min */
export function proximaEspera(quedasSeguidas) {
    return Math.min(ESPERA_MAX_MS, ESPERA_MIN_MS * 2 ** Math.max(0, quedasSeguidas - 1));
}

/** Depois de quanto tempo no ar a queda deixa de contar como "seguida" */
export function contaComoSeguida(tempoNoArMs) {
    return tempoNoArMs < ESTAVEL_MS;
}

function agoraBR() {
    return new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

function escreveLog(texto) {
    fs.promises.appendFile(LOG, texto).catch(() => {});
}

/** Aviso ao dono. Hoje: diário (monitor em vermelho) + log. Depois: chat do Tagged. */
function avisarDono(texto) {
    console.log(`🛡️  ${texto}`);
    escreveLog(`\n[vigia ${agoraBR()}] ${texto}\n`);
    fs.promises
        .appendFile(DIARIO, JSON.stringify({ quando: new Date().toISOString(), tipo: "motor", aviso: texto }) + "\n")
        .catch(() => {});
}

function main() {
    fs.mkdirSync(PASTA_DADOS, { recursive: true });
    // log grande demais: guarda o anterior como motor.log.1 e começa outro
    try {
        if (fs.statSync(LOG).size > LOG_MAX_BYTES) fs.renameSync(LOG, `${LOG}.1`);
    } catch {}

    let motor = null;
    let ligadoEm = 0;
    let quedasSeguidas = 0;
    let falhasDeSaude = 0;
    let esperandoVolta = false;
    let encerrando = false;
    let timerReligar = null;

    function ligar() {
        timerReligar = null;
        ligadoEm = Date.now();
        falhasDeSaude = 0;
        motor = spawn(process.execPath, ["src/server.js"], { cwd: RAIZ, env: { ...process.env, BOTAI_VIGIA_PID: String(process.pid) }, stdio: ["ignore", "pipe", "pipe"] });
        for (const saida of [motor.stdout, motor.stderr]) {
            saida.on("data", (b) => {
                process.stdout.write(b);
                escreveLog(b);
            });
        }
        motor.on("exit", (codigo, sinal) => {
            motor = null;
            if (encerrando) return;
            esperandoVolta = true;
            const noAr = Date.now() - ligadoEm;
            quedasSeguidas = contaComoSeguida(noAr) ? quedasSeguidas + 1 : 1;
            const espera = proximaEspera(quedasSeguidas);
            avisarDono(
                `⚠️ MOTOR CAIU às ${agoraBR()} (código ${codigo ?? sinal}). ` +
                    `Ligando de novo em ${Math.round(espera / 1000)} s` +
                    (quedasSeguidas > 1 ? ` — ${quedasSeguidas}ª queda seguida.` : ".")
            );
            timerReligar = setTimeout(ligar, espera);
        });
    }

    async function checarSaude() {
        if (!motor || encerrando) return;
        if (Date.now() - ligadoEm < 30000) return; // dá tempo de ligar
        try {
            const r = await fetch(`http://127.0.0.1:${PORTA}/health`, { signal: AbortSignal.timeout(10000) });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            if (esperandoVolta) avisarDono(`✅ Motor de volta e respondendo (${agoraBR()}).`);
            esperandoVolta = false;
            falhasDeSaude = 0;
        } catch (e) {
            falhasDeSaude++;
            if (falhasDeSaude >= FALHAS_PARA_REINICIAR && motor) {
                avisarDono(`⚠️ Motor TRAVADO (não respondeu ${falhasDeSaude} vezes: ${e.message}). Reiniciando.`);
                falhasDeSaude = 0;
                motor.kill();
            }
        }
    }

    function encerrar() {
        encerrando = true;
        clearTimeout(timerReligar);
        console.log("\n🛡️  Vigia encerrando o motor...");
        if (!motor) process.exit(0);
        motor.once("exit", () => process.exit(0));
        motor.kill("SIGINT");
        setTimeout(() => process.exit(0), 8000).unref();
    }
    process.on("SIGINT", encerrar);
    process.on("SIGTERM", encerrar);

    avisarDono(`🛡️ Vigia ligado às ${agoraBR()}: motor subindo na porta ${PORTA}.`);
    ligar();
    setInterval(checarSaude, CHECAGEM_MS);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
