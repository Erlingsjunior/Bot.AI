#!/usr/bin/env node
/**
 * VERIFICAR AS RECEITAS QUE JÁ TEMOS: cada receita ainda "pendente" passa pelo
 * verificador (ia.js), que confere passo a passo na documentação oficial da Microsoft.
 *   - confirmada → ganha "verificado: ia AAAA-MM-DD (confiança)", tema e link oficial;
 *   - corrigida  → é reescrita já corrigida, no mesmo lugar e com o mesmo código;
 *   - descartada → sai da biblioteca e vai para receitas/_descartadas/ com o motivo.
 * Receitas "verificado: sim" (conferidas pela equipe) não são tocadas.
 *
 *   npm run conhecimento:verificar                  # todas as pendentes
 *   npm run conhecimento:verificar -- --codigos VEN-OUT-01,ESC-OUT-01
 *   npm run conhecimento:verificar -- --refazer     # inclui as já verificadas pela IA (rever de tempos em tempos)
 */
import "dotenv/config";
import { exigirApiPaga } from "./api-paga.js";
import fs from "node:fs/promises";
import path from "node:path";
import { carregarReceitas, receitaParaDica, receitaParaMarkdown, substituirReceita, PASTA_RECEITAS } from "./receitas.js";
import { verificarDica, gasto, custoUSD } from "./ia.js";

function arg(nome, padrao) {
    const i = process.argv.indexOf(`--${nome}`);
    return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : padrao;
}

try {
    exigirApiPaga("A verificação com IA (verificar.js)");
} catch (e) {
    console.error(e.message);
    process.exit(1);
}

const codigos = arg("codigos", "").split(",").filter(Boolean);
const refazer = process.argv.includes("--refazer");
const paralelo = Number(arg("paralelo", 4));
const hoje = new Date().toISOString().slice(0, 10);

const todas = await carregarReceitas();
const fila = todas.filter((r) => (codigos.length ? codigos.includes(r.codigo) : refazer ? !/^sim\b/i.test(r.verificado) : /^pendente/i.test(r.verificado)));
console.log(`🔍 ${fila.length} receitas para verificar (de ${todas.length})`);

const placar = { confirmada: 0, corrigida: 0, descartada: 0, erro: 0 };
const notas = [];
let i = 0;
// um arquivo por vez para cada gravação (várias verificações correm em paralelo)
let gravando = Promise.resolve();
const gravar = (fn) => (gravando = gravando.then(fn, fn));

await Promise.all(
    Array.from({ length: Math.min(paralelo, fila.length) }, async () => {
        while (i < fila.length) {
            const r = fila[i++];
            const arquivo = path.join(PASTA_RECEITAS, r.arquivo);
            try {
                const v = await verificarDica(receitaParaDica(r));
                placar[v.veredito]++;
                if (v.veredito === "erro") {
                    console.warn(`   ⏳ ${r.codigo} continua pendente — ${v.motivo}`);
                    continue;
                }
                notas.push(`- **${r.codigo}** ${r.titulo} — ${v.veredito} (${v.confianca}): ${v.motivo}`);
                if (v.veredito === "descartada") {
                    await gravar(async () => {
                        await substituirReceita(arquivo, r.codigo, null);
                        const desc = path.join(PASTA_RECEITAS, "_descartadas", `${hoje}.md`);
                        await fs.mkdir(path.dirname(desc), { recursive: true });
                        const existe = await fs.stat(desc).catch(() => null);
                        await fs.appendFile(desc, (existe ? "" : "# Receitas descartadas pelo verificador\n\n") + `## ${r.codigo} | ${r.titulo}\nmotivo: ${v.motivo}\n${r.origem.map((u) => `origem: ${u}`).join("\n")}\n\n${r.texto}\n\n`);
                    });
                    console.log(`   ❌ ${r.codigo} descartada — ${v.motivo.slice(0, 160)}`);
                } else {
                    const md = receitaParaMarkdown(v.dica, r.codigo, {
                        tema: v.tema,
                        leia: v.leia.length ? v.leia : r.leia,
                        origem: r.origem,
                        verificado: `ia ${hoje} (${v.confianca})`,
                    });
                    await gravar(() => substituirReceita(arquivo, r.codigo, md));
                    console.log(`   ${v.veredito === "confirmada" ? "✅" : "🛠️ "} ${r.codigo} ${v.veredito} (${v.confianca})${v.veredito === "corrigida" ? " — " + v.motivo.slice(0, 160) : ""}`);
                }
            } catch (e) {
                placar.erro++;
                console.warn(`   ⚠️  ${r.codigo}: ${e.message}`);
            }
        }
    })
);
await gravando;

const dir = path.join(process.cwd(), "reports", "especialista-m365");
await fs.mkdir(dir, { recursive: true });
const rel = path.join(dir, `verificacao-${hoje}.md`);
await fs.appendFile(rel, `# Verificação das receitas — ${hoje}\n\n${JSON.stringify(placar)} · ≈ US$ ${custoUSD().toFixed(2)}\n\n${notas.sort().join("\n")}\n\n`);
console.log(`\n🧾 ${placar.confirmada} confirmadas · ${placar.corrigida} corrigidas · ${placar.descartada} descartadas · ${placar.erro} erros`);
console.log(`   IA: ${gasto.chamadas} chamadas, ${gasto.buscas} buscas, ≈ US$ ${custoUSD().toFixed(2)} · relatório: ${rel}`);
console.log("   agora: npm run conhecimento:receitas");
