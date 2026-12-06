/**
 * RECEITAS: o conteúdo NOSSO da biblioteca (dicas aprendidas em blogs, fóruns e
 * documentação, reescritas com nossas palavras). Ficam em data/conhecimento/receitas/
 * (fora do Git: o repositório é público e as receitas são patrimônio).
 *
 * Formato (um arquivo .md pode ter várias):
 *
 *   ## VEN-OUT-01 | Título da receita
 *   area: VEN | apps: OUT, CPC | licenca: Microsoft 365 Copilot | verificado: pendente
 *   leia: https://...            (0 ou mais: onde a pessoa lê mais / de onde veio a ideia)
 *   origem: https://...          (0 ou mais: onde aprendemos a dica; não vai para o cliente)
 *
 *   Quando usar: ...
 *   Passo a passo: ...
 */
import fs from "node:fs/promises";
import path from "node:path";

export const PASTA_RECEITAS = path.join(process.cwd(), "data", "conhecimento", "receitas");

/** Lê as receitas de um texto .md */
export function lerReceitas(md, arquivo = "") {
    const blocos = String(md).replace(/\r\n/g, "\n").split(/^## /m).slice(1);
    const out = [];
    for (const b of blocos) {
        const linhas = b.split("\n");
        const cab = linhas.shift().match(/^([A-Z]{2,3}-[A-Z]{3}-\d{2,4})\s*\|\s*(.+)$/);
        if (!cab) continue;
        const meta = {};
        const leia = [];
        const origem = [];
        while (linhas.length && /^\s*(area|leia|origem):/i.test(linhas[0])) {
            const l = linhas.shift();
            if (/^leia:/i.test(l)) leia.push(l.replace(/^leia:\s*/i, "").trim());
            else if (/^origem:/i.test(l)) origem.push(l.replace(/^origem:\s*/i, "").trim());
            else for (const parte of l.split("|")) {
                const [k, ...v] = parte.split(":");
                meta[k.trim().toLowerCase()] = v.join(":").trim();
            }
        }
        const apps = (meta.apps || "").split(",").map((a) => a.trim()).filter(Boolean);
        const texto = linhas.join("\n").trim();
        if (!texto) continue;
        out.push({
            id: cab[1],
            codigo: cab[1],
            titulo: cab[2].trim(),
            secao: "",
            area: meta.area || cab[1].split("-")[0],
            apps,
            assuntos: [meta.area || cab[1].split("-")[0], ...apps],
            tema: meta.tema || "",
            licencaUsuario: meta.licenca || "",
            verificado: meta.verificado || "pendente",
            leia,
            origem,
            url: leia[0] || "",
            fonte: "receitas",
            licenca: "nossa",
            arquivo,
            texto,
        });
    }
    return out;
}

/** receita conferida: pela equipe ("sim") ou pelo verificador nas fontes oficiais ("ia") */
export const verificada = (r) => /^(sim|ia)\b/i.test(r.verificado || "");

/** Todas as receitas da pasta (inclusive subpastas, como colheita/; pastas com "_" na frente ficam de fora) */
export async function carregarReceitas(pasta = PASTA_RECEITAS) {
    const out = [];
    const andar = async (dir) => {
        for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) {
                if (!e.name.startsWith("_")) await andar(p);
            }
            else if (e.name.endsWith(".md")) out.push(...lerReceitas(await fs.readFile(p, "utf8"), path.relative(pasta, p)));
        }
    };
    await andar(pasta);
    const vistos = new Set();
    return out.filter((r) => !vistos.has(r.codigo) && vistos.add(r.codigo));
}

const umaLinha = (t) => String(t ?? "").replace(/\s+/g, " ").trim();

/**
 * Dica (formato da IA) → receita em markdown.
 * extra: { tema, leia: [], origem: [], verificado }
 */
export function receitaParaMarkdown(d, codigo, extra = {}) {
    const { tema = "", leia = [], origem = [], verificado = "pendente (colheita)" } = typeof extra === "string" ? { origem: [extra] } : extra;
    const passos = (d.passos || []).map((p, i) => `${i + 1}. ${umaLinha(p).replace(/^\d+[.)]\s*/, "")}`).join("\n");
    return [
        `## ${codigo} | ${umaLinha(d.titulo)}`,
        `area: ${d.area} | apps: ${(d.apps || []).join(", ")}${tema && tema !== "nenhum" ? ` | tema: ${tema}` : ""} | licenca: ${umaLinha(d.licenca) || "não informado"} | verificado: ${verificado}`,
        ...leia.filter(Boolean).map((u) => `leia: ${u}`),
        ...origem.filter(Boolean).map((u) => `origem: ${u}`),
        "",
        `Quando usar: ${umaLinha(d.quando_usar)}`,
        "Passo a passo:",
        passos,
        ...(umaLinha(d.pedido_pronto) ? [`Pedido pronto: "${umaLinha(d.pedido_pronto).replace(/^"|"$/g, "")}"`] : []),
        ...(umaLinha(d.cuidado) ? [`Cuidado: ${umaLinha(d.cuidado)}`] : []),
        "",
    ].join("\n");
}

/** Receita do disco → dica (para mandar ao verificador) */
export function receitaParaDica(r) {
    const linhas = r.texto.split("\n").map((l) => l.trim()).filter(Boolean);
    const achar = (rot) => (linhas.find((l) => l.startsWith(rot)) || "").slice(rot.length).trim();
    const passos = linhas.filter((l) => /^\d+[.)]\s/.test(l));
    return {
        area: r.area,
        apps: r.apps,
        titulo: r.titulo,
        quando_usar: achar("Quando usar:"),
        passos: passos.length ? passos : linhas.filter((l) => !/^(Quando usar|Pedido pronto|Cuidado|Passo a passo):/.test(l)),
        pedido_pronto: achar("Pedido pronto:").replace(/^"|"$/g, ""),
        cuidado: achar("Cuidado:"),
        licenca: r.licencaUsuario,
    };
}

/** Troca (ou apaga, com novo = null) a receita `codigo` dentro de um arquivo .md */
export async function substituirReceita(arquivo, codigo, novo) {
    const md = (await fs.readFile(arquivo, "utf8")).replace(/\r\n/g, "\n");
    const partes = md.split(/^(?=## )/m);
    const i = partes.findIndex((p) => p.startsWith(`## ${codigo} `) || p.startsWith(`## ${codigo}|`));
    if (i < 0) throw new Error(`${codigo} não está em ${arquivo}`);
    partes[i] = novo ? novo.replace(/\n*$/, "\n\n") : "";
    await fs.writeFile(arquivo, partes.join("").replace(/\n{3,}/g, "\n\n"));
}

/** Próximo número livre para um código ÁREA-APP */
export function proximoCodigo(existentes, area, app) {
    const prefixo = `${area}-${app}-`;
    const n = existentes
        .filter((c) => c.startsWith(prefixo))
        .map((c) => Number(c.slice(prefixo.length)) || 0);
    return prefixo + String((n.length ? Math.max(...n) : 0) + 1).padStart(2, "0");
}
