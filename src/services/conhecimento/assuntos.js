/**
 * MAPA DE ASSUNTOS (o "carrossel")
 *
 * Cada pergunta, receita e trecho recebe códigos de assunto: uma ÁREA
 * (RH, VEN, ALM...) e um ou mais APLICATIVOS (EXL, OUT, PAU...). A busca
 * descobre primeiro os assuntos da pergunta — em microssegundos, por termos —
 * e procura só nessas gavetas. É o "começar perto da resposta", por assunto.
 */
import fs from "node:fs";

export function semAcento(t) {
    return String(t ?? "")
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase();
}

/** texto pronto para procurar termos por começo de palavra */
function preparar(texto) {
    return " " + semAcento(texto).replace(/[^a-z0-9-]+/g, " ") + " ";
}

export class MapaDeAssuntos {
    /** @param {{ areas: Record<string, {nome:string, termos:string[]}>, apps: Record<string, {nome:string, termos:string[]}> }} mapa */
    constructor(mapa) {
        this.areas = mapa.areas;
        this.apps = mapa.apps;
        this.termos = []; // [codigo, tipo, termo preparado]
        for (const [tipo, grupo] of [["area", mapa.areas], ["app", mapa.apps]]) {
            for (const [codigo, def] of Object.entries(grupo)) {
                for (const t of def.termos) {
                    const limpo = semAcento(t).replace(/[^a-z0-9-]+/g, " ").trim();
                    // termo curto ("ti", "ia", "rh") só vale como palavra inteira; o resto vale como começo de palavra
                    this.termos.push([codigo, tipo, limpo.length <= 3 ? ` ${limpo} ` : ` ${limpo}`]);
                }
            }
        }
    }

    static deArquivo(caminho) {
        return new MapaDeAssuntos(JSON.parse(fs.readFileSync(caminho, "utf8")));
    }

    /**
     * Assuntos de um texto, do mais forte ao mais fraco.
     * @returns {{ areas: string[], apps: string[], notas: Record<string, number> }}
     */
    detectar(texto) {
        const t = preparar(texto);
        const notas = {};
        for (const [codigo, , termo] of this.termos) {
            if (t.includes(termo)) notas[codigo] = (notas[codigo] || 0) + 1 + termo.length / 20; // termo mais longo = mais certeiro
        }
        const ordem = (grupo) =>
            Object.keys(grupo)
                .filter((c) => notas[c])
                .sort((a, b) => notas[b] - notas[a]);
        return { areas: ordem(this.areas), apps: ordem(this.apps), notas };
    }

    /** Códigos para guardar num trecho/receita (área e apps mais fortes) */
    codigos(texto, { maxAreas = 2, maxApps = 3 } = {}) {
        const d = this.detectar(texto);
        return [...d.areas.slice(0, maxAreas), ...d.apps.slice(0, maxApps)];
    }
}
