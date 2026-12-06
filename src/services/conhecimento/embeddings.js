/**
 * MODELOS QUE TRANSFORMAM TEXTO EM VETOR (embeddings) PARA A BASE DE CONHECIMENTO
 *
 * Três opções com a mesma cara { nome, dim, perguntas(textos), documentos(textos) }:
 *
 * - "local-e5" (PADRÃO): multilingual-e5-small rodando DENTRO do Node
 *   (onnxruntime-web). Grátis, sem internet, bom em português. Os arquivos
 *   do modelo ficam em data/modelos/ (scripts/conhecimento/baixar-modelo.js).
 * - "nvidia": serviço da NVIDIA (compatível com OpenAI), modelo multilíngue.
 *   Chave no .env: NVIDIA_API_KEY (ou a LLM_FALLBACK_KEY, se ela for da NVIDIA).
 * - "lmstudio": o LM Studio local (nomic), como a busca dos robôs de hoje.
 *   Só para comparação: não serve para produção.
 *
 * Todo vetor sai NORMALIZADO (tamanho 1): a semelhança vira um produto escalar.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const MODELO_LOCAL = {
    repo: "Xenova/multilingual-e5-small",
    pasta: path.join(process.cwd(), "data", "modelos", "multilingual-e5-small"),
    maxTokens: 512,
};

export function normalizar(v) {
    const out = v instanceof Float32Array ? v : Float32Array.from(v);
    let n = 0;
    for (let i = 0; i < out.length; i++) n += out[i] * out[i];
    n = Math.sqrt(n) || 1;
    for (let i = 0; i < out.length; i++) out[i] /= n;
    return out;
}

// ─── local-e5 ─────────────────────────────────────────────────────────────
let localPronto = null;

async function carregarLocal() {
    localPronto ||= (async () => {
        const pasta = MODELO_LOCAL.pasta;
        const arquivo = path.join(pasta, "model_quantized.onnx");
        if (!(await fs.stat(arquivo).catch(() => null))) {
            throw new Error(`modelo local não encontrado em ${pasta}. Rode: node scripts/conhecimento/baixar-modelo.js`);
        }
        const [{ Tokenizer }, ort] = await Promise.all([import("@huggingface/tokenizers"), import("onnxruntime-web")]);
        ort.env.wasm.numThreads = Math.max(1, Math.min(8, os.cpus().length - 1));
        ort.env.logLevel = "error";
        const [tokJson, tokCfg, modelo] = await Promise.all([
            fs.readFile(path.join(pasta, "tokenizer.json"), "utf8").then(JSON.parse),
            fs.readFile(path.join(pasta, "tokenizer_config.json"), "utf8").then(JSON.parse),
            fs.readFile(arquivo),
        ]);
        const tokenizer = new Tokenizer(tokJson, tokCfg);
        const sessao = await ort.InferenceSession.create(modelo, { executionProviders: ["wasm"] });
        return { ort, tokenizer, sessao };
    })();
    try {
        return await localPronto;
    } catch (e) {
        localPronto = null;
        throw e;
    }
}

async function embedLocal(textos) {
    const { ort, tokenizer, sessao } = await carregarLocal();
    const saida = [];
    // lotes pequenos e de tamanho parecido: menos preenchimento, mais rápido
    const ordem = textos.map((t, i) => i).sort((a, b) => textos[a].length - textos[b].length);
    for (let ini = 0; ini < ordem.length; ini += 16) {
        const idx = ordem.slice(ini, ini + 16);
        const encs = idx.map((i) => {
            let ids = tokenizer.encode(textos[i]).ids;
            if (ids.length > MODELO_LOCAL.maxTokens) ids = [...ids.slice(0, MODELO_LOCAL.maxTokens - 1), ids[ids.length - 1]];
            return ids;
        });
        const L = Math.max(...encs.map((e) => e.length));
        const B = encs.length;
        const ids = new BigInt64Array(B * L);
        const mask = new BigInt64Array(B * L);
        encs.forEach((e, b) => e.forEach((id, j) => ((ids[b * L + j] = BigInt(id)), (mask[b * L + j] = 1n))));
        const feeds = {
            input_ids: new ort.Tensor("int64", ids, [B, L]),
            attention_mask: new ort.Tensor("int64", mask, [B, L]),
        };
        if (sessao.inputNames.includes("token_type_ids")) feeds.token_type_ids = new ort.Tensor("int64", new BigInt64Array(B * L), [B, L]);
        const out = await sessao.run(feeds);
        const h = out.last_hidden_state || out[sessao.outputNames[0]];
        const D = h.dims[2];
        const data = h.data;
        // média dos tokens reais (mean pooling), como o e5 pede
        encs.forEach((e, b) => {
            const v = new Float32Array(D);
            for (let j = 0; j < e.length; j++) for (let d = 0; d < D; d++) v[d] += data[(b * L + j) * D + d];
            saida[idx[b]] = normalizar(v);
        });
    }
    return saida;
}

// ─── serviços compatíveis com OpenAI (NVIDIA, LM Studio) ───────────────────
async function embedHttp({ url, chave, modelo, extra = {}, timeoutMs = 60_000 }, textos) {
    const saida = [];
    for (let i = 0; i < textos.length; i += 32) {
        const lote = textos.slice(i, i + 32);
        for (let tentativa = 1; ; tentativa++) {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), timeoutMs);
            try {
                const res = await fetch(`${url.replace(/\/$/, "")}/embeddings`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", Authorization: `Bearer ${chave || "sem-chave"}` },
                    body: JSON.stringify({ model: modelo, input: lote, encoding_format: "float", ...extra }),
                    signal: ctrl.signal,
                });
                if (res.status === 429 && tentativa < 5) {
                    await new Promise((r) => setTimeout(r, 2000 * tentativa));
                    continue;
                }
                // 422 = o filtro de "segurança de conteúdo" do serviço recusou algum texto do lote:
                // manda um por um; o recusado fica sem vetor (só a busca por palavras o encontra)
                if (res.status === 422 && /safety|content/i.test(await res.clone().text())) {
                    if (lote.length === 1) {
                        recusados.total++;
                        saida.push(null);
                        break;
                    }
                    for (const t of lote) saida.push(...(await embedHttp({ url, chave, modelo, extra, timeoutMs }, [t])));
                    break;
                }
                if (!res.ok) throw new Error(`embeddings HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
                const json = await res.json();
                for (const d of json.data.sort((a, b) => a.index - b.index)) saida.push(normalizar(d.embedding));
                break;
            } finally {
                clearTimeout(timer);
            }
        }
    }
    const dim = saida.find(Boolean)?.length;
    return dim ? saida.map((v) => v || new Float32Array(dim)) : saida;
}

/** Quantos textos o serviço recusou (filtro de conteúdo) nesta execução */
export const recusados = { total: 0 };

function chaveNvidia() {
    if (process.env.NVIDIA_API_KEY) return process.env.NVIDIA_API_KEY;
    if (/nvidia/i.test(process.env.LLM_FALLBACK_URL || "")) return process.env.LLM_FALLBACK_KEY;
    return "";
}

/** @typedef {{ nome: string, perguntas: (t: string[]) => Promise<Float32Array[]>, documentos: (t: string[]) => Promise<Float32Array[]> }} Embedder */

/** @returns {Embedder} */
export function criarEmbedder(nome = process.env.CONHECIMENTO_EMBEDDINGS || "local-e5") {
    if (nome === "local-e5") {
        return {
            nome,
            perguntas: (t) => embedLocal(t.map((x) => `query: ${x}`)),
            documentos: (t) => embedLocal(t.map((x) => `passage: ${x}`)),
        };
    }
    if (nome.startsWith("nvidia")) {
        // nvidia            → nvidia/nemotron-3.5-embed-1b (multilíngue, separa pergunta de documento)
        // nvidia:<modelo>   → outro modelo do catálogo da NVIDIA
        const modelo = nome.split(":")[1] || "nvidia/nemotron-3.5-embed-1b";
        const cfg = { url: "https://integrate.api.nvidia.com/v1", chave: chaveNvidia(), modelo };
        const tipo = (input_type) => (/nv-embed|nemoretriever|embedqa|nemotron.*embed/i.test(modelo) ? { input_type, truncate: "END" } : {});
        return {
            nome,
            perguntas: (t) => embedHttp({ ...cfg, extra: tipo("query") }, t),
            documentos: (t) => embedHttp({ ...cfg, extra: tipo("passage") }, t),
        };
    }
    if (nome === "lmstudio") {
        const cfg = {
            url: process.env.EMBEDDINGS_URL || process.env.LM_STUDIO_URL || "http://localhost:1234/v1",
            chave: "lm-studio",
            modelo: process.env.EMBEDDINGS_MODEL || "text-embedding-nomic-embed-text-v1.5",
        };
        return {
            nome,
            perguntas: (t) => embedHttp(cfg, t.map((x) => `search_query: ${x}`)),
            documentos: (t) => embedHttp(cfg, t.map((x) => `search_document: ${x}`)),
        };
    }
    throw new Error(`modelo de embeddings desconhecido: ${nome}`);
}
