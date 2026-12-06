/*
 * Monitor do chat web: mostra ao vivo as perguntas que chegam e o que o bot respondeu.
 *   npm run monitor            → últimas 10 conversas e depois fica acompanhando
 *   npm run monitor -- 30      → mostra as últimas 30 antes
 * Lê data/chat-ao-vivo.jsonl, que o motor (npm start) escreve. Ctrl+C para sair.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ARQUIVO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "chat-ao-vivo.jsonl");
const quantas = Number(process.argv[2]) || 10;

const c = { cinza: "\x1b[90m", ciano: "\x1b[36m", verde: "\x1b[32m", amarelo: "\x1b[33m", fim: "\x1b[0m" };
const linhaFina = c.cinza + "─".repeat(Math.min(process.stdout.columns || 80, 100)) + c.fim;

// cada visitante ganha sempre a mesma cor: dá para seguir várias conversas ao mesmo tempo
const CORES = [196, 208, 226, 46, 51, 33, 129, 201, 214, 118, 39, 165];
function corDoVisitante(id = "") {
    let h = 0;
    for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return `\x1b[1;38;5;${CORES[h % CORES.length]}m`;
}

function mostra(linha) {
    let x;
    try {
        x = JSON.parse(linha);
    } catch {
        return;
    }
    if (x.tipo === "agendamento" || x.tipo === "resumo" || x.tipo === "motor") {
        const largura = Math.min(process.stdout.columns || 80, 100);
        // motor caiu/voltou (vem do vigia): fundo vermelho
        const cor = x.tipo === "resumo" ? "\x1b[1;30;46m" : x.tipo === "motor" ? "\x1b[1;97;41m" : "\x1b[1;30;45m";
        if (x.tipo !== "resumo") process.stdout.write("\x07"); // alerta sonoro: a aba do terminal pisca
        console.log(cor + " ".repeat(largura) + c.fim);
        const linhas = [...String(x.aviso).split("\n"), `às ${new Date(x.quando).toLocaleTimeString("pt-BR")}`];
        for (const l of linhas) console.log(`${cor}  ${l.padEnd(largura - 2)}${c.fim}`);
        console.log(cor + " ".repeat(largura) + c.fim);
        return;
    }
    const hora = new Date(x.quando).toLocaleTimeString("pt-BR");
    const seg = (x.ms / 1000).toFixed(1);
    const lento = x.ms > 8000 ? c.amarelo : c.cinza;
    console.log(linhaFina);
    console.log(`${c.cinza}${hora} · ${x.bot} ·${c.fim} ${corDoVisitante(x.sessao)}● visitante ${x.sessao}${c.fim} ${lento}(${seg} s)${c.fim}`);
    console.log(`${c.ciano}👤 ${x.pergunta}${c.fim}`);
    if (!x.respostas?.length) console.log(`${c.amarelo}🙋 (atendimento passou para uma pessoa)${c.fim}`);
    for (const r of x.respostas || []) console.log(`${c.verde}🤖 ${r}${c.fim}`);
}

console.log(`📺 Monitor do chat · ${ARQUIVO}\n   Esperando conversas... (Ctrl+C para sair)`);

let lido = 0;
if (fs.existsSync(ARQUIVO)) {
    const tudo = fs.readFileSync(ARQUIVO, "utf8");
    tudo.trim().split("\n").filter(Boolean).slice(-quantas).forEach(mostra);
    lido = Buffer.byteLength(tudo);
}

let resto = "";
fs.watchFile(ARQUIVO, { interval: 700 }, (agora) => {
    if (agora.size < lido) lido = 0; // arquivo apagado ou recriado
    if (agora.size === lido) return;
    const fd = fs.openSync(ARQUIVO, "r");
    const buf = Buffer.alloc(agora.size - lido);
    fs.readSync(fd, buf, 0, buf.length, lido);
    fs.closeSync(fd);
    lido = agora.size;
    const partes = (resto + buf.toString("utf8")).split("\n");
    resto = partes.pop();
    partes.filter(Boolean).forEach(mostra);
});
