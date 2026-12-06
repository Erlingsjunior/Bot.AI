#!/usr/bin/env node
/**
 * Baixa o modelo de busca por significado que roda DENTRO do Node
 * (multilingual-e5-small, versão compacta int8, ~135 MB no total).
 * Fica em data/modelos/ (fora do Git). Rodar uma vez por máquina/servidor:
 *
 *   node scripts/conhecimento/baixar-modelo.js
 *
 * Licença do modelo: MIT (intfloat/multilingual-e5-small; conversão Xenova).
 */
import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { MODELO_LOCAL } from "../../src/services/conhecimento/embeddings.js";

const ARQUIVOS = [
    ["tokenizer.json", "tokenizer.json"],
    ["tokenizer_config.json", "tokenizer_config.json"],
    ["config.json", "config.json"],
    ["onnx/model_quantized.onnx", "model_quantized.onnx"],
];

await fs.mkdir(MODELO_LOCAL.pasta, { recursive: true });
for (const [remoto, local] of ARQUIVOS) {
    const destino = path.join(MODELO_LOCAL.pasta, local);
    if (await fs.stat(destino).catch(() => null)) {
        console.log(`✔ já existe: ${local}`);
        continue;
    }
    const url = `https://huggingface.co/${MODELO_LOCAL.repo}/resolve/main/${remoto}`;
    console.log(`⬇ ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(destino + ".parcial"));
    await fs.rename(destino + ".parcial", destino);
    console.log(`✔ ${local}: ${((await fs.stat(destino)).size / 1e6).toFixed(1)} MB`);
}
console.log(`\nModelo pronto em ${MODELO_LOCAL.pasta}`);
