import { parseCsv } from "../catalog.js";
import { normalize } from "../branch-profiles.js";

/**
 * LISTA DE CONTATOS para e-mail marketing.
 * Lê a planilha do dono, limpa e explica o que fez — mesmo espírito do
 * leitor de catálogo: nada é descartado em silêncio.
 */

export const MAX_CONTACTS = 200_000;

const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

/** Erros de digitação comuns em domínios brasileiros */
const TYPOS = {
    "gmial.com": "gmail.com",
    "gmai.com": "gmail.com",
    "gmail.con": "gmail.com",
    "gmail.com.br": "gmail.com",
    "gamil.com": "gmail.com",
    "hotmial.com": "hotmail.com",
    "hotmal.com": "hotmail.com",
    "hotmail.con": "hotmail.com",
    "outlok.com": "outlook.com",
    "yaho.com.br": "yahoo.com.br",
    "yahoo.com.b": "yahoo.com.br",
    "uol.com": "uol.com.br",
    "bol.com": "bol.com.br",
};

/** Provedores de e-mail descartável: quase nunca são clientes reais */
const DISPOSABLE = new Set(["mailinator.com", "10minutemail.com", "guerrillamail.com", "tempmail.com", "yopmail.com", "trashmail.com"]);

export function normalizeEmail(raw) {
    return String(raw ?? "").trim().toLowerCase().replace(/^mailto:/, "").replace(/[<>"';,]/g, "");
}

/**
 * @param {string} csvText
 * @param {{ suppressed?: Set<string> }} opts  descadastros/rejeições anteriores do dono
 * @returns {{ ok, contacts: {email, nome?}[], errors, warnings, stats }}
 */
export function importContacts(csvText, { suppressed = new Set() } = {}) {
    const errors = [];
    const warnings = [];
    const stats = { linhas: 0, validos: 0, duplicados: 0, invalidos: 0, corrigidos: 0, descadastrados: 0, descartaveis: 0 };
    const { rows } = parseCsv(csvText);

    if (!rows.length) {
        errors.push("A planilha está vazia.");
        return { ok: false, contacts: [], errors, warnings, stats };
    }

    // Descobre a coluna de e-mail pelo cabeçalho; se não houver cabeçalho, pela 1ª coluna com "@"
    const header = rows[0].map((h) => normalize(h).replace(/[^a-z]/g, ""));
    let emailCol = header.findIndex((h) => /^(email|emails|mail|correio|enderecodeemail|emailaddress)$/.test(h));
    let nameCol = header.findIndex((h) => /^(nome|name|cliente|nomecompleto)$/.test(h));
    let start = 1;
    if (emailCol < 0) {
        emailCol = rows[0].findIndex((c) => c.includes("@"));
        nameCol = -1;
        start = 0; // primeira linha já é dado
    }
    if (emailCol < 0) {
        errors.push('Não encontrei a coluna de e-mail. Use um cabeçalho chamado "email".');
        return { ok: false, contacts: [], errors, warnings, stats };
    }

    const dataRows = rows.slice(start).filter((r) => r.some((c) => c.trim()));
    stats.linhas = dataRows.length;
    if (dataRows.length > MAX_CONTACTS) {
        errors.push(`A lista tem ${dataRows.length} linhas; o limite por campanha é ${MAX_CONTACTS}.`);
        return { ok: false, contacts: [], errors, warnings, stats };
    }

    const seen = new Set();
    const contacts = [];
    const typoExamples = [];
    for (const row of dataRows) {
        let email = normalizeEmail(row[emailCol]);
        const [user, domain] = email.split("@");
        if (domain && TYPOS[domain]) {
            if (typoExamples.length < 3) typoExamples.push(`${email} → ${user}@${TYPOS[domain]}`);
            email = `${user}@${TYPOS[domain]}`;
            stats.corrigidos++;
        }
        if (!EMAIL_RE.test(email)) {
            stats.invalidos++;
            continue;
        }
        if (seen.has(email)) {
            stats.duplicados++;
            continue;
        }
        seen.add(email);
        if (suppressed.has(email)) {
            stats.descadastrados++;
            continue;
        }
        if (DISPOSABLE.has(email.split("@")[1])) {
            stats.descartaveis++;
            continue;
        }
        const nome = nameCol >= 0 ? String(row[nameCol] ?? "").trim().replace(/\s+/g, " ") : "";
        contacts.push(nome ? { email, nome } : { email });
    }
    stats.validos = contacts.length;

    if (typoExamples.length) warnings.push(`Corrigi ${stats.corrigidos} e-mail(s) com erro de digitação no domínio (ex.: ${typoExamples.join("; ")}).`);
    if (stats.invalidos) warnings.push(`${stats.invalidos} linha(s) sem e-mail válido foram ignoradas.`);
    if (stats.duplicados) warnings.push(`${stats.duplicados} e-mail(s) repetido(s) foram removidos.`);
    if (stats.descadastrados) warnings.push(`${stats.descadastrados} pessoa(s) já pediram para não receber e-mails e ficaram de fora.`);
    if (stats.descartaveis) warnings.push(`${stats.descartaveis} e-mail(s) descartável(is) foram removidos.`);
    if (!contacts.length) errors.push("Nenhum e-mail válido sobrou na lista.");

    return { ok: errors.length === 0, contacts, errors, warnings, stats };
}

export function formatContactsReport(r) {
    const n = (x) => x.toLocaleString("pt-BR");
    if (!r.ok) return `⚠️ Não consegui usar a lista:\n${r.errors.map((e) => `• ${e}`).join("\n")}`;
    let text = `✅ Li sua lista: ${n(r.stats.linhas)} linhas, *${n(r.stats.validos)} contatos prontos* para envio.`;
    if (r.warnings.length) text += `\n\n${r.warnings.map((w) => `• ${w}`).join("\n")}`;
    return text;
}

// ---------------------------------------------------------------- descadastros

/** Lista de supressão por dono: quem saiu, quem rejeitou, quem reclamou de spam */
export function suppressionOf(db, ownerId) {
    const all = (db.data.suppression ||= {});
    return new Set(all[ownerId] || []);
}

export async function suppress(db, ownerId, email, reason = "descadastro") {
    const all = (db.data.suppression ||= {});
    const list = new Set(all[ownerId] || []);
    list.add(normalizeEmail(email));
    all[ownerId] = [...list];
    (db.data.suppressionLog ||= []).push({ ownerId, email: normalizeEmail(email), reason, at: new Date().toISOString() });
    await db.save();
}
