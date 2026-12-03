/**
 * OFICINA DE ROSTOS: servidor local que mostra os vídeos brutos ao navegador
 * e salva os recortes que o navegador grava (canvas + MediaRecorder).
 * Não precisa de ffmpeg: todo o trabalho de imagem roda no navegador.
 *
 * Uso:
 *   node ferramentas/oficina-de-rostos/servidor.mjs <pasta-dos-videos> <projeto.json> [porta]
 *
 *   <pasta-dos-videos>  onde estão os .mp4 originais (ex.: C:/Users/Ling/Downloads/modelos)
 *   <projeto.json>      o roteiro do lote: personagens, recortes e trechos (ver exemplo-marina-dave.json)
 *   saída               <pasta-dos-videos>/saida (fora do Git; você escolhe o que vai para src/web/avatares)
 *
 * Páginas (abra no navegador, com a aba NA FRENTE: aba em segundo plano grava travado):
 *   /momentos.html                  folha de quadros a cada 0,5 s de cada vídeo, para escolher os trechos
 *   /camera.html?modo=previa        prévia da câmera que segue (8 quadros por recorte)
 *   /camera.html?modo=gravar        grava os recortes inteiros (um por vídeo)
 *   /camera.html?modo=trechos       grava os trechos curtos
 *   /camera.html?modo=previa&so=marina-oi,dave-oi   só alguns
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [, , pastaArg, projetoArg, portaArg] = process.argv;
if (!pastaArg || !projetoArg) {
    console.error("uso: node servidor.mjs <pasta-dos-videos> <projeto.json> [porta]");
    process.exit(1);
}
const PASTA = path.resolve(pastaArg);
const PROJETO = path.resolve(projetoArg);
const PORTA = Number(portaArg) || 3010;
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SAIDA = path.join(PASTA, "saida");
fs.mkdirSync(SAIDA, { recursive: true });

// a ordem da lista é a ordem alfabética: "v": 1 é o primeiro .mp4 da pasta
const videos = () => fs.readdirSync(PASTA).filter((f) => f.toLowerCase().endsWith(".mp4")).sort(); // ordem por código (a mesma do Windows)

function serveVideo(req, res, arquivo) {
    const f = path.join(PASTA, path.basename(arquivo));
    if (!fs.existsSync(f)) {
        res.statusCode = 404;
        return res.end();
    }
    // o navegador precisa de Range para pular para um segundo do vídeo
    const tam = fs.statSync(f).size;
    res.setHeader("content-type", "video/mp4");
    res.setHeader("accept-ranges", "bytes");
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
    if (!m) {
        res.setHeader("content-length", tam);
        return fs.createReadStream(f).pipe(res);
    }
    const ini = m[1] ? +m[1] : 0;
    const fim = m[2] ? +m[2] : tam - 1;
    res.statusCode = 206;
    res.setHeader("content-range", `bytes ${ini}-${fim}/${tam}`);
    res.setHeader("content-length", fim - ini + 1);
    fs.createReadStream(f, { start: ini, end: fim }).pipe(res);
}

http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (req.method === "POST" && url.pathname === "/salvar") {
        const nome = path.basename(url.searchParams.get("nome") || "x.mp4");
        if (!/^[a-z0-9-]+\.(mp4|jpg)$/i.test(nome)) {
            res.statusCode = 400;
            return res.end("nome inválido");
        }
        const partes = [];
        req.on("data", (c) => partes.push(c));
        req.on("end", () => {
            fs.writeFileSync(path.join(SAIDA, nome), Buffer.concat(partes));
            console.log("salvo", nome);
            res.end("ok");
        });
        return;
    }
    if (url.pathname === "/lista") {
        res.setHeader("content-type", "application/json");
        return res.end(JSON.stringify(videos()));
    }
    if (url.pathname === "/projeto") {
        res.setHeader("content-type", "application/json");
        return res.end(fs.readFileSync(PROJETO));
    }
    if (url.pathname.startsWith("/v/")) return serveVideo(req, res, decodeURIComponent(url.pathname.slice(3)));
    const f = path.join(AQUI, url.pathname === "/" ? "index.html" : path.basename(url.pathname));
    if (fs.existsSync(f)) {
        if (f.endsWith(".html")) res.setHeader("content-type", "text/html; charset=utf-8");
        return fs.createReadStream(f).pipe(res);
    }
    res.statusCode = 404;
    res.end();
}).listen(PORTA, () => console.log(`oficina de rostos em http://localhost:${PORTA}  (vídeos: ${PASTA}, saída: ${SAIDA})`));
