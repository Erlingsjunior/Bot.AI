/**
 * BASE DE CONHECIMENTO EM DISCO (para agentes especialistas)
 *
 * Uma base é uma pasta em data/conhecimento/bases/<nome>/ com:
 *   - pedacos.json            os pedaços (título, seção, link, licença, texto)
 *   - vetores-<modelo>.bin    um vetor por pedaço (Float32, normalizado)
 *   - info.json               modelo usado, tamanho, quando foi montada, fontes
 *
 * Os vetores são calculados UMA vez (scripts/conhecimento/montar.js) e só
 * lidos na partida: nada é recalculado a cada reinício. Na hora da pergunta
 * só a PERGUNTA vira vetor (~5 ms no modelo local).
 *
 * A busca é mista:
 *   1. por significado (vetores): acha "aprovar férias" em "fluxo de aprovação";
 *   2. por palavras (BM25): acha nomes exatos ("XLOOKUP", "Planner");
 * e junta as duas listas (fusão por posição, RRF). Se o modelo falhar, fica
 * só a busca por palavras: o atendimento nunca para por causa disto.
 *
 * Aguenta dezenas de milhares de pedaços com varredura direta: 50 mil × 384
 * números ≈ 75 MB de memória e ~20 ms por busca.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { criarEmbedder } from "./embeddings.js";

export const PASTA_BASES = path.join(process.cwd(), "data", "conhecimento", "bases");

// ─── palavras ─────────────────────────────────────────────────────────────
const PARADAS = new Set(
    (
        "a o e é de da do das dos em no na nos nas um uma uns umas para pra por com sem que se ao aos à às ou como mais " +
        "meu minha meus minhas seu sua seus suas eu você voce vocês nós ele ela eles elas isso isto esse essa este esta " +
        "the of and to in for on with is are be by an or as it this that from at can you your how what which use using " +
        "qual quais quando onde porque já tem ter ser foi são sao está esta estao muito pode posso fazer faço consigo"
    )
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .split(" ")
);

/** minúsculas, sem acento, sem palavras vazias; cortadas em 6 letras (junta plural/verbo: aprovação ≈ aprovar) */
export function palavras(texto) {
    return String(texto)
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 1 && !PARADAS.has(w))
        .map((w) => (w.length > 6 ? w.slice(0, 6) : w));
}

class IndicePalavras {
    constructor(textos) {
        this.N = textos.length;
        this.tam = new Uint16Array(this.N);
        this.postings = new Map(); // palavra → [docId, freq, docId, freq...]
        let soma = 0;
        textos.forEach((t, id) => {
            const ws = palavras(t);
            this.tam[id] = Math.min(ws.length, 65535);
            soma += ws.length;
            const freq = new Map();
            for (const w of ws) freq.set(w, (freq.get(w) || 0) + 1);
            for (const [w, f] of freq) {
                let p = this.postings.get(w);
                if (!p) this.postings.set(w, (p = []));
                p.push(id, f);
            }
        });
        this.media = soma / Math.max(1, this.N);
    }

    buscar(consulta, k) {
        const k1 = 1.2;
        const b = 0.75;
        const notas = new Map();
        for (const w of new Set(palavras(consulta))) {
            const p = this.postings.get(w);
            if (!p) continue;
            const df = p.length / 2;
            const idf = Math.log(1 + (this.N - df + 0.5) / (df + 0.5));
            for (let i = 0; i < p.length; i += 2) {
                const id = p[i];
                const f = p[i + 1];
                const s = (idf * f * (k1 + 1)) / (f + k1 * (1 - b + (b * this.tam[id]) / this.media));
                notas.set(id, (notas.get(id) || 0) + s);
            }
        }
        return topK([...notas], k);
    }
}

function topK(pares, k) {
    return pares.sort((a, b) => b[1] - a[1]).slice(0, k);
}

/** texto usado tanto no vetor quanto nas palavras: título e seção dão contexto */
export function textoDoPedaco(p) {
    return `${p.titulo}${p.secao ? ` — ${p.secao}` : ""}\n${p.texto}`;
}

// ─── a base ───────────────────────────────────────────────────────────────
export class BaseDeConhecimento {
    /**
     * @param {{ pedacos: object[], vetores?: Float32Array|null, dim?: number, info?: object,
     *           embedder?: import("./embeddings.js").Embedder|null }} dados
     */
    constructor({ pedacos, vetores = null, dim = 0, info = {}, embedder = null }) {
        this.pedacos = pedacos;
        this.vetores = vetores;
        this.dim = dim;
        this.info = info;
        this.embedder = embedder;
        this.indice = new IndicePalavras(pedacos.map(textoDoPedaco));
        this.cacheConsultas = new Map();
        this.modeloForaAte = 0;
        // gavetas do carrossel: código de assunto (VEN, EXL, PAU...) → ids dos pedaços
        this.porAssunto = new Map();
        pedacos.forEach((p, id) => {
            for (const c of p.assuntos || []) {
                if (!this.porAssunto.has(c)) this.porAssunto.set(c, []);
                this.porAssunto.get(c).push(id);
            }
        });
    }

    /**
     * Pedaços das gavetas pedidas, com quantos códigos cada um acerta.
     * Área E aplicativo juntos valem mais que só um dos dois.
     * @returns {Map<number, number>} id → acertos
     */
    gavetas(assuntos = []) {
        const acertos = new Map();
        for (const c of new Set(assuntos)) for (const id of this.porAssunto.get(c) || []) acertos.set(id, (acertos.get(id) || 0) + 1);
        return acertos;
    }

    /** Carrega do disco. modelo: o mesmo usado na montagem (info.json diz qual). */
    static async abrir(nome, { pasta = PASTA_BASES, embedder } = {}) {
        const dir = path.join(pasta, nome);
        const info = JSON.parse(await fs.readFile(path.join(dir, "info.json"), "utf8"));
        const pedacos = JSON.parse(await fs.readFile(path.join(dir, "pedacos.json"), "utf8"));
        let vetores = null;
        const arq = path.join(dir, `vetores-${info.modelo.replace(/[^a-z0-9.-]+/gi, "_")}.bin`);
        const buf = await fs.readFile(arq).catch(() => null);
        if (buf && buf.byteLength === pedacos.length * info.dim * 4) {
            vetores = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
        } else {
            console.warn(`⚠️  Base "${nome}": vetores ausentes ou desatualizados; usando só a busca por palavras`);
        }
        return new BaseDeConhecimento({
            pedacos,
            vetores,
            dim: info.dim,
            info,
            embedder: vetores ? (embedder ?? criarEmbedder(info.modelo)) : null,
        });
    }

    get tamanho() {
        return this.pedacos.length;
    }

    async vetorDaPergunta(q) {
        if (this.cacheConsultas.has(q)) return this.cacheConsultas.get(q);
        const [v] = await this.embedder.perguntas([q]);
        if (this.cacheConsultas.size > 500) this.cacheConsultas.delete(this.cacheConsultas.keys().next().value);
        this.cacheConsultas.set(q, v);
        return v;
    }

    /** @param {Iterable<number>|null} [so] varre só estes pedaços (a gaveta); null = todos */
    buscarPorVetor(v, k, so = null) {
        const D = this.dim;
        const M = this.vetores;
        const lista = so ? [...so] : null;
        const N = lista ? lista.length : this.pedacos.length;
        // guarda só os k melhores (sem ordenar tudo)
        const ids = new Int32Array(k).fill(-1);
        const notas = new Float32Array(k).fill(-Infinity);
        for (let n = 0; n < N; n++) {
            const i = lista ? lista[n] : n;
            let s = 0;
            const o = i * D;
            for (let d = 0; d < D; d++) s += M[o + d] * v[d];
            if (s > notas[k - 1]) {
                let j = k - 1;
                while (j > 0 && notas[j - 1] < s) {
                    notas[j] = notas[j - 1];
                    ids[j] = ids[j - 1];
                    j--;
                }
                notas[j] = s;
                ids[j] = i;
            }
        }
        const out = [];
        for (let j = 0; j < k; j++) if (ids[j] >= 0) out.push([ids[j], notas[j]]);
        return out;
    }

    /**
     * Os melhores trechos para a pergunta.
     * @param {string} pergunta
     * assuntos: códigos da pergunta (do MapaDeAssuntos). Se a gaveta tem material
     * suficiente, procura SÓ nela (mais rápido e mais certeiro); se é pequena, procura
     * em tudo e dá um empurrão para quem é da gaveta.
     * @param {{ limite?: number, porPagina?: number, modo?: "misto"|"vetor"|"palavras", assuntos?: string[] }} [opts]
     * @returns {Promise<Array<object & { nota: number }>>}
     */
    async buscar(pergunta, { limite = 8, porPagina = 2, modo = "misto", assuntos = [] } = {}) {
        const q = String(pergunta || "").trim();
        if (!q || !this.pedacos.length) return [];
        const fundo = Math.max(50, limite * 6);
        const listas = [];
        const acertos = assuntos.length ? this.gavetas(assuntos) : null;
        const soGaveta = acertos && acertos.size >= Math.max(limite * 3, 30) ? acertos : null;
        const parecido = new Map(); // id → semelhança por significado (0 a 1), para quem quiser um corte mínimo

        if (modo !== "palavras" && this.vetores && this.embedder && Date.now() >= this.modeloForaAte) {
            try {
                const itens = this.buscarPorVetor(await this.vetorDaPergunta(q), fundo, soGaveta ? soGaveta.keys() : null);
                for (const [id, s] of itens) parecido.set(id, s);
                listas.push({ peso: 1, itens });
            } catch (e) {
                this.modeloForaAte = Date.now() + 60_000;
                console.warn(`⚠️  Busca por significado da base indisponível (${e.message}); usando palavras`);
            }
        }
        if (modo !== "vetor" || !listas.length) {
            let itens = this.indice.buscar(q, soGaveta ? fundo * 4 : fundo);
            if (soGaveta) itens = itens.filter(([id]) => soGaveta.has(id)).slice(0, fundo);
            listas.push({ peso: modo === "palavras" ? 1 : 0.6, itens });
        }

        // fusão por posição (RRF): o que aparece bem nas duas listas sobe
        const nota = new Map();
        for (const { peso, itens } of listas) {
            itens.forEach(([id], pos) => nota.set(id, (nota.get(id) || 0) + peso / (60 + pos + 1)));
        }
        // gaveta pequena: quem é do assunto ganha um empurrão (≈ subir umas 10 posições)
        if (acertos && !soGaveta) for (const [id, n] of acertos) if (nota.has(id)) nota.set(id, nota.get(id) + 0.004 * Math.min(n, 2));
        const ordem = topK([...nota], fundo);

        // no máximo `porPagina` trechos da mesma página: mais variedade de fontes
        const porUrl = new Map();
        const escolhidos = [];
        for (const [id, s] of ordem) {
            const p = this.pedacos[id];
            const pagina = (p.url || p.id).split("#")[0];
            const n = porUrl.get(pagina) || 0;
            if (n >= porPagina) continue;
            porUrl.set(pagina, n + 1);
            const sim = parecido.get(id);
            escolhidos.push({ ...p, nota: Number(s.toFixed(5)), ...(sim != null && { parecido: Number(sim.toFixed(3)) }) });
            if (escolhidos.length >= limite) break;
        }
        return escolhidos;
    }
}

// Bases abertas no processo (uma por nome), carregadas na primeira vez que alguém pede.
const abertas = new Map();

/** @returns {Promise<BaseDeConhecimento|null>} null se a base ainda não foi montada */
export function abrirBase(nome) {
    if (!abertas.has(nome)) {
        abertas.set(
            nome,
            BaseDeConhecimento.abrir(nome).catch((e) => {
                console.warn(`⚠️  Base de conhecimento "${nome}" indisponível: ${e.message}`);
                abertas.delete(nome); // tenta de novo na próxima
                return null;
            })
        );
    }
    return abertas.get(nome);
}

/** Para testes: registra uma base em memória com um nome */
export function registrarBase(nome, base) {
    abertas.set(nome, Promise.resolve(base));
}
