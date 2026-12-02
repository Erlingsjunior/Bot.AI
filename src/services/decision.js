import { OUT_OF_SCOPE_MARKER } from "../config/prompt-core.js";

/**
 * DECISÃO DA IA: a IA não só escreve a resposta, ela diz O QUE FAZER, em JSON:
 *
 *   {"acao": "responder" | "encaminhar" | "chamar_humano" | "fora_do_escopo",
 *    "destino": "<id do encaminhamento>" | null,
 *    "resposta": "texto que o cliente lê"}
 *
 * O código CONFERE a decisão (ação conhecida? destino existe na config?) e só
 * então age. Nada de lista de palavras: quem entende a mensagem é a IA; quem
 * garante que a ação é válida é o código.
 *
 * Tolerante a tudo que um modelo local faz de errado: cercas ```json, texto
 * antes/depois do JSON, JSON cortado no meio (resposta longa) e texto puro
 * no formato antigo (marcadores [FORA_DO_ESCOPO] / [ATENDIMENTO_HUMANO]).
 */

export const ACTIONS = ["responder", "encaminhar", "chamar_humano", "fora_do_escopo"];
const HUMAN_MARKER = "[ATENDIMENTO_HUMANO]";

/** Tira o primeiro objeto JSON de um texto (ignora cercas e conversa em volta) */
function extractJson(raw) {
    const start = raw.indexOf("{");
    if (start < 0) return null;
    let depth = 0;
    let inString = false;
    for (let i = start; i < raw.length; i++) {
        const ch = raw[i];
        if (inString) {
            if (ch === "\\") i++;
            else if (ch === '"') inString = false;
        } else if (ch === '"') inString = true;
        else if (ch === "{") depth++;
        else if (ch === "}" && --depth === 0) {
            try {
                return JSON.parse(raw.slice(start, i + 1));
            } catch {
                return null;
            }
        }
    }
    return null;
}

/** JSON cortado (estourou o limite de tokens): recupera o que der dos campos */
function salvageJson(raw) {
    if (!/"(acao|resposta)"\s*:/.test(raw)) return null;
    const field = (name) => raw.match(new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`))?.[1];
    const unescape = (s) => {
        try {
            return JSON.parse(`"${s.replace(/\\$/, "")}"`);
        } catch {
            return s.replace(/\\n/g, "\n").replace(/\\"/g, '"');
        }
    };
    const resposta = field("resposta");
    return { acao: field("acao"), destino: field("destino"), resposta: resposta == null ? "" : unescape(resposta) };
}

const norm = (v) =>
    String(v ?? "")
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/[\s-]+/g, "_");

/**
 * @param {string} raw  o que a IA devolveu
 * @param {{ routes?: {id:string}[] }} [config]  para conferir o destino
 * @returns {{ acao: string, destino: string|null, resposta: string, formato: "json"|"json-cortado"|"texto" }}
 */
export function parseDecision(raw, config = {}) {
    const text = String(raw ?? "")
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .trim();

    let data = extractJson(text);
    let formato = "json";
    if (!data) {
        data = salvageJson(text);
        formato = "json-cortado";
    }

    // Formato antigo / modelo que ignorou o JSON: texto puro com marcadores
    if (!data) {
        if (text.includes(HUMAN_MARKER)) return { acao: "chamar_humano", destino: null, resposta: text.replace(HUMAN_MARKER, "").trim(), formato: "texto" };
        if (text.includes(OUT_OF_SCOPE_MARKER)) return { acao: "fora_do_escopo", destino: null, resposta: text.replace(OUT_OF_SCOPE_MARKER, "").trim(), formato: "texto" };
        return { acao: "responder", destino: null, resposta: text, formato: "texto" };
    }

    let acao = norm(data.acao);
    if (acao.startsWith("encaminhar")) acao = "encaminhar";
    if (/humano|pessoa|atendente/.test(acao)) acao = "chamar_humano";
    if (/fora/.test(acao)) acao = "fora_do_escopo";
    if (!ACTIONS.includes(acao)) acao = "responder";

    // O destino tem que existir na config: a IA não inventa para onde mandar
    let destino = null;
    if (acao === "encaminhar") {
        const wanted = norm(data.destino || String(data.acao).split(":")[1]);
        const route = (config.routes || []).find((r) => norm(r.id) === wanted) || ((config.routes || []).length === 1 && !wanted ? config.routes[0] : null);
        if (route) destino = route.id;
        else acao = "responder";
    }

    let resposta = typeof data.resposta === "string" ? data.resposta : String(data.resposta ?? "");
    // Marcadores antigos dentro do JSON também valem
    if (resposta.includes(HUMAN_MARKER)) acao = "chamar_humano";
    if (resposta.includes(OUT_OF_SCOPE_MARKER)) acao = "fora_do_escopo";
    resposta = resposta.replace(HUMAN_MARKER, "").replace(OUT_OF_SCOPE_MARKER, "").trim();

    return { acao, destino, resposta, formato };
}
