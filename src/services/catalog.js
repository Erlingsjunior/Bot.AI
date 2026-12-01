import { normalize } from "./branch-profiles.js";

/**
 * Catálogo por planilha: modelo para download, leitura e revisão automática.
 *
 * Fluxo: o dono baixa o modelo do ramo → preenche no Excel/Google Planilhas →
 * salva como CSV → envia pelo site → importCatalog() devolve os itens prontos
 * e um relatório linha a linha do que precisa corrigir.
 */

export const MAX_ROWS = 500;
const MAX_NAME = 80;
const MAX_DESCRIPTION = 300;

// ---------------------------------------------------------------- CSV

/** Lê CSV com ; , ou TAB, aspas, BOM e quebras de linha dentro de aspas */
export function parseCsv(text) {
    let src = String(text ?? "").replace(/^﻿/, "");
    const firstLine = src.split(/\r?\n/)[0] || "";
    const delimiter = [";", ",", "\t"]
        .map((d) => ({ d, n: firstLine.split(d).length }))
        .sort((a, b) => b.n - a.n)[0].d;

    const rows = [];
    let row = [];
    let field = "";
    let quoted = false;
    for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (quoted) {
            if (ch === '"' && src[i + 1] === '"') {
                field += '"';
                i++;
            } else if (ch === '"') {
                quoted = false;
            } else {
                field += ch;
            }
        } else if (ch === '"') {
            quoted = true;
        } else if (ch === delimiter) {
            row.push(field);
            field = "";
        } else if (ch === "\n" || ch === "\r") {
            if (ch === "\r" && src[i + 1] === "\n") i++;
            row.push(field);
            rows.push(row);
            row = [];
            field = "";
        } else {
            field += ch;
        }
    }
    if (field !== "" || row.length) {
        row.push(field);
        rows.push(row);
    }
    return { delimiter, rows };
}

function csvField(value) {
    const v = String(value ?? "");
    return /[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Modelo para download: BOM (acentos certos no Excel) + cabeçalho + exemplos */
export function buildTemplateCsv(catalog) {
    const lines = [catalog.colunas.map((c) => csvField(c.nome)).join(";")];
    for (const ex of catalog.exemplos || []) lines.push(ex.map(csvField).join(";"));
    return "﻿" + lines.join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------- valores

/** "R$ 1.299,90", "299", "299.90", "299 reais" → número; "a combinar" → erro */
export function parsePrice(raw) {
    const v = normalize(raw).replace(/r\$|reais|real|brl/g, "").replace(/\s/g, "");
    if (!v) return { ok: false, empty: true };
    if (/^(gratis|gratuito|free)$/.test(v)) return { ok: true, value: 0 };
    let n;
    if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(v)) n = Number(v.replace(/\./g, "").replace(",", ".")); // 1.299,90
    else if (/^\d+,\d{1,2}$/.test(v)) n = Number(v.replace(",", ".")); // 299,90
    else if (/^\d+(\.\d{1,2})?$/.test(v)) n = Number(v); // 299 ou 299.90
    else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(v)) n = Number(v.replace(/,/g, "")); // 1,299.90
    else return { ok: false, error: `"${raw}" não é um preço (use só números, ex.: 299,90)` };
    return { ok: true, value: Math.round(n * 100) / 100 };
}

/** "60", "60 min", "1h", "1h30", "1:30", "90 minutos" → minutos */
export function parseMinutes(raw) {
    const v = normalize(raw).replace(/\s/g, "");
    if (!v) return { ok: false, empty: true };
    let m;
    if ((m = v.match(/^(\d+)(min|mins|minuto|minutos)?$/))) return { ok: true, value: Number(m[1]) };
    if ((m = v.match(/^(\d+)(h|hora|horas)(\d{1,2})?(min|m)?$/))) return { ok: true, value: Number(m[1]) * 60 + Number(m[3] || 0) };
    if ((m = v.match(/^(\d+):(\d{2})$/))) return { ok: true, value: Number(m[1]) * 60 + Number(m[2]) };
    return { ok: false, error: `"${raw}" não é uma duração (use minutos, ex.: 60)` };
}

function parseYesNo(raw) {
    const v = normalize(raw);
    if (!v) return { ok: true, value: false };
    if (/^(sim|s|yes|y|x|true|1)$/.test(v)) return { ok: true, value: true };
    if (/^(nao|n|no|false|0|-)$/.test(v)) return { ok: true, value: false };
    return { ok: false, error: `"${raw}" deveria ser sim ou não` };
}

function slug(text) {
    return normalize(text).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "item";
}

function median(nums) {
    const s = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// ---------------------------------------------------------------- importação

/**
 * Lê e revisa a planilha preenchida.
 * @returns {{ ok, items, errors: {linha, msg}[], warnings: {linha, msg}[], destino }}
 *   ok = false quando há erros que impedem usar o catálogo.
 */
export function importCatalog(csvText, catalog) {
    const errors = [];
    const warnings = [];
    const items = [];
    const { rows } = parseCsv(csvText);

    if (/Ã[\u0080-¿]|Ã§|Ã£|Ã©|Ã³/.test(csvText)) {
        warnings.push({ linha: null, msg: "Os acentos estão quebrados (ex.: 'Ã©'). Salve a planilha como 'CSV UTF-8'." });
    }

    const dataRows = rows.slice(1).map((r, i) => ({ r, linha: i + 2 })).filter(({ r }) => r.some((c) => c.trim()));
    if (!rows.length || !dataRows.length) {
        errors.push({ linha: null, msg: "A planilha está vazia. Preencha a partir da linha 2." });
        return { ok: false, items, errors, warnings, destino: catalog.destino };
    }
    if (dataRows.length > MAX_ROWS) {
        errors.push({ linha: null, msg: `A planilha tem ${dataRows.length} itens; o limite é ${MAX_ROWS}.` });
        return { ok: false, items, errors, warnings, destino: catalog.destino };
    }

    // Cabeçalho: casa cada coluna do modelo com a coluna do arquivo (nome ou apelido)
    const header = rows[0].map((h) => normalize(h).replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""));
    const colIndex = new Map();
    const used = new Set();
    for (const col of catalog.colunas) {
        const names = [col.nome, ...(col.aliases || [])].map((n) => normalize(n).replace(/[^a-z0-9]+/g, "_"));
        const idx = header.findIndex((h, i) => !used.has(i) && names.includes(h));
        if (idx >= 0) {
            colIndex.set(col.nome, idx);
            used.add(idx);
        }
    }
    header.forEach((h, i) => {
        if (!used.has(i) && h) warnings.push({ linha: 1, msg: `A coluna "${rows[0][i].trim()}" não faz parte do modelo e foi ignorada.` });
    });

    const priceCols = catalog.colunas.filter((c) => c.tipo === "preco");
    const hasVariants = priceCols.some((c) => c.variante);
    const missing = catalog.colunas.filter((c) => c.obrigatoria && !colIndex.has(c.nome));
    if (hasVariants && !priceCols.some((c) => colIndex.has(c.nome))) {
        missing.push({ nome: priceCols.map((c) => c.nome).join(" / ") });
    }
    if (missing.length) {
        errors.push({
            linha: 1,
            msg: `Faltam colunas obrigatórias: ${missing.map((c) => c.nome).join(", ")}. Use o modelo do BotAí sem apagar o cabeçalho.`,
        });
        return { ok: false, items, errors, warnings, destino: catalog.destino };
    }

    const seen = new Map();
    for (const { r, linha } of dataRows) {
        const get = (col) => (colIndex.has(col.nome) ? String(r[colIndex.get(col.nome)] ?? "").trim() : "");
        const base = {};
        const prices = [];
        let rowOk = true;

        for (const col of catalog.colunas) {
            const raw = get(col);
            if (col.tipo === "preco") {
                const p = parsePrice(raw);
                if (p.ok) prices.push({ variante: col.variante || null, value: p.value });
                else if (!p.empty) {
                    errors.push({ linha, msg: `${col.nome}: ${p.error}` });
                    rowOk = false;
                }
                continue;
            }
            if (col.tipo === "minutos") {
                const m = parseMinutes(raw);
                if (m.ok) base[col.campo] = m.value;
                else if (m.empty && col.obrigatoria) {
                    errors.push({ linha, msg: `${col.nome}: está vazio (informe a duração em minutos)` });
                    rowOk = false;
                } else if (!m.empty) {
                    errors.push({ linha, msg: `${col.nome}: ${m.error}` });
                    rowOk = false;
                }
                continue;
            }
            if (col.tipo === "simnao") {
                const b = parseYesNo(raw);
                if (b.ok) base[col.campo] = b.value;
                else warnings.push({ linha, msg: `${col.nome}: ${b.error}; considerei "não".` });
                continue;
            }
            if (!raw && col.obrigatoria) {
                errors.push({ linha, msg: `${col.nome}: está vazio` });
                rowOk = false;
                continue;
            }
            if (raw) base[col.campo] = raw.replace(/\s+/g, " ");
        }

        if (!prices.length && !errors.some((e) => e.linha === linha && /preco|pre[çc]o/i.test(e.msg))) {
            errors.push({ linha, msg: `${hasVariants ? "Preencha pelo menos um preço" : "preco: está vazio"}${base.name ? ` ("${base.name}")` : ""}` });
            rowOk = false;
        }
        if (!rowOk) continue;

        if (base.name.length > MAX_NAME) warnings.push({ linha, msg: `Nome muito longo (${base.name.length} letras). Resuma e use a descrição para detalhes.` });
        if ((base.description || "").length > MAX_DESCRIPTION) warnings.push({ linha, msg: `Descrição muito longa (${base.description.length} letras). O bot fica melhor com até ${MAX_DESCRIPTION}.` });
        if (base.duration === 0 && catalog.destino === "services") warnings.push({ linha, msg: "Duração 0 minutos: confira." });

        const multi = prices.length > 1;
        for (const p of prices) {
            const name = multi && p.variante ? `${base.name} (${p.variante})` : base.name;
            const key = normalize(name);
            if (seen.has(key)) {
                warnings.push({ linha, msg: `"${name}" já aparece na linha ${seen.get(key)}; mantive só a primeira.` });
                continue;
            }
            seen.set(key, linha);
            if (p.value === 0) warnings.push({ linha, msg: `"${name}" está com preço 0 (grátis). Está certo?` });
            items.push({
                id: slug(name),
                ...base,
                name,
                price: p.value,
                ...(multi && p.variante ? { variant: p.variante } : {}),
                _linha: linha,
            });
        }
    }

    // Preços fora da curva (provável erro de digitação: 2990 em vez de 29,90)
    const positive = items.filter((i) => i.price > 0);
    if (positive.length >= 4) {
        const med = median(positive.map((i) => i.price));
        for (const it of positive) {
            if (it.price > med * 15 || it.price < med / 15) {
                warnings.push({
                    linha: it._linha,
                    msg: `"${it.name}" custa R$ ${it.price.toFixed(2).replace(".", ",")}, bem diferente dos outros itens. Confira se não faltou ou sobrou vírgula.`,
                });
            }
        }
    }

    // IDs únicos
    const ids = new Set();
    for (const it of items) {
        let id = it.id;
        for (let n = 2; ids.has(id); n++) id = `${it.id}-${n}`;
        it.id = id;
        ids.add(id);
        delete it._linha;
    }

    return { ok: errors.length === 0, items, errors, warnings, destino: catalog.destino };
}

/** Relatório em português para o Dave mandar ao dono */
export function formatReport(report, titulo = "catálogo") {
    const n = report.items.length;
    let text = report.ok
        ? `✅ Li seu ${titulo}: ${n} ${n === 1 ? "item" : "itens"} prontos.`
        : `⚠️ Encontrei ${report.errors.length} ${report.errors.length === 1 ? "problema" : "problemas"} no seu ${titulo}. Corrija e envie de novo:`;
    const fmt = (e) => `• ${e.linha ? `Linha ${e.linha}: ` : ""}${e.msg}`;
    if (report.errors.length) text += "\n" + report.errors.slice(0, 15).map(fmt).join("\n");
    if (report.errors.length > 15) text += `\n• ... e mais ${report.errors.length - 15}.`;
    if (report.warnings.length) {
        text += `\n\n${report.ok ? "Só confira estes pontos:" : "Também vale conferir:"}\n` + report.warnings.slice(0, 10).map(fmt).join("\n");
    }
    return text;
}

/**
 * Catálogo grande não cabe inteiro no prompt: escolhe os itens mais
 * relevantes para a mensagem do cliente (busca por palavras).
 */
export function selectCatalog(items, query, limit = 60) {
    if (items.length <= limit) return items;
    const words = normalize(query).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    const scored = items.map((it, i) => {
        const hay = normalize(`${it.name} ${it.description || ""} ${it.category || ""}`);
        const score = words.reduce((s, w) => s + (hay.includes(w) ? (normalize(it.name).includes(w) ? 3 : 1) : 0), 0);
        return { it, i, score };
    });
    return scored
        .sort((a, b) => b.score - a.score || a.i - b.i)
        .slice(0, limit)
        .sort((a, b) => a.i - b.i)
        .map((s) => s.it);
}
