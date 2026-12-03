import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * ROSTOS ANIMADOS DOS AGENTES
 *
 * Cada personagem tem uma foto (parado) e, para cada emoção, UMA LISTA de
 * vídeos já recortados no rosto (src/web/avatares/): os de 10 s originais e
 * os trechos curtos (1 a 3 s) tirados do melhor momento deles. A janela
 * sorteia um da lista, então o mesmo gesto não se repete igual toda vez.
 * O JSON do negócio escolhe o personagem em `web.avatar` ("marina", "dave").
 *
 * Emoções:
 *   a IA escolhe ("expressao" na decisão): veja EXPRESSOES em services/decision.js
 *   pensando, escrevendo → a janela mostra enquanto espera a resposta
 *   parado               → a foto, quando nada está acontecendo
 *
 * Personagem sem vídeo de uma emoção usa o mais parecido (ex.: o Dave tímido
 * = o sorriso calmo dele).
 */
export const AVATARES = {
    marina: {
        foto: "marina.jpg",
        videos: {
            oi: ["marina-oi.mp4", "marina-aceno.mp4"],
            tchau: ["marina-tchau.mp4", "marina-aceno.mp4"],
            rindo: ["marina-rindo.mp4", "marina-gargalhada.mp4", "marina-risadinha.mp4"],
            feliz: ["marina-feliz.mp4", "marina-sorriso.mp4", "marina-risadinha.mp4"],
            explicando: ["marina-explicando.mp4", "marina-gesto.mp4"],
            anotando: ["marina-concentrada.mp4", "marina-digitando.mp4"],
            piscadinha: ["marina-piscadinha.mp4"],
            timida: ["marina-timida.mp4"],
            curiosa: ["marina-curiosa.mp4"],
            concordando: ["marina-concordando.mp4", "marina-sorriso.mp4"],
            pensando: ["marina-pensando.mp4", "marina-pensativa.mp4"],
            escrevendo: ["marina-escrevendo.mp4", "marina-digitando.mp4"],
        },
    },
    dave: {
        foto: "dave.jpg",
        videos: {
            oi: ["dave-oi.mp4", "dave-aceno.mp4"],
            tchau: ["dave-aceno.mp4"],
            rindo: ["dave-rindo.mp4", "dave-risada.mp4", "dave-sorrisao.mp4"],
            feliz: ["dave-sorrisao.mp4", "dave-sorriso.mp4", "dave-rindo.mp4"],
            explicando: ["dave-explicando.mp4", "dave-falando.mp4", "dave-explica-curto.mp4"],
            anotando: ["dave-anotando.mp4", "dave-anotando-curto.mp4", "dave-concentrado.mp4"],
            piscadinha: ["dave-piscadinha.mp4", "dave-piscadinha2.mp4"],
            timida: ["dave-sorriso.mp4"],
            curiosa: ["dave-ideia.mp4"],
            concordando: ["dave-sorriso.mp4", "dave-piscadinha.mp4"],
            pensando: ["dave-pensando.mp4", "dave-pensativo.mp4"],
            escrevendo: ["dave-escrevendo.mp4", "dave-digitando.mp4"],
        },
    },
};

/** Arquivos que podem ser servidos (nada de caminho vindo de fora) */
export const ARQUIVOS_DE_AVATAR = new Set(Object.values(AVATARES).flatMap((a) => [a.foto, ...Object.values(a.videos).flat()]));

const PASTA = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web", "avatares");
/** Versão = data do arquivo: trocou o vídeo, muda o endereço e o navegador baixa o novo (o cache é longo) */
function versao(f) {
    try {
        return Math.floor(fs.statSync(path.join(PASTA, f)).mtimeMs / 1000).toString(36);
    } catch {
        return "0";
    }
}

/** O personagem do negócio, com os caminhos públicos (listas por emoção), ou null */
export function avatarDoNegocio(config) {
    const a = AVATARES[config?.web?.avatar];
    if (!a) return null;
    const url = (f) => `/avatares/${f}?v=${versao(f)}`;
    return { foto: url(a.foto), videos: Object.fromEntries(Object.entries(a.videos).map(([k, lista]) => [k, lista.map(url)])) };
}
