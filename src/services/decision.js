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

    resposta = limpaOpcoesNoTexto(resposta);
    // um jeito OU outro: com opções dentro da frase, sem botões embaixo (nada repetido)
    const sugestoes = opcoesNoTexto(resposta).length ? [] : limpaSugestoes(data.sugestoes, semMarcas(resposta));
    const reacao = limpaReacao(data.reacao);
    const expressoes = limpaExpressoes(data.expressao ?? data.expressoes, reacao);
    const decisao = { acao, destino, resposta, formato, sugestoes, reacao, expressao: expressoes[0] || null };
    // duas emoções em ordem (ex.: ri e depois explica): a janela engata uma na outra
    if (expressoes.length > 1) decisao.expressoes = expressoes;
    return decisao;
}

/**
 * EXPRESSÃO DO ROSTO: a IA escolhe qual animação do personagem acompanha a
 * fala (o rosto no topo do chat). "pensando" e "escrevendo" a janela mostra
 * sozinha enquanto espera a resposta; estas aqui são as que dependem do
 * sentido da conversa. Sem escolha válida, cai na reação (😂 → rindo) ou fica parado.
 */
export const EXPRESSOES = ["oi", "tchau", "rindo", "feliz", "explicando", "anotando", "piscadinha", "timida", "curiosa", "concordando"];
const EXPRESSAO_DA_REACAO = { "😂": "rindo", "🎉": "feliz", "❤️": "timida", "🙏": "feliz", "👏": "feliz", "🙌": "feliz", "🔥": "feliz", "😊": "feliz", "👍": "concordando", "😮": "curiosa" };

export function limpaExpressao(v, reacao = null) {
    const e = norm(v);
    if (EXPRESSOES.includes(e)) return e;
    return EXPRESSAO_DA_REACAO[reacao] || null;
}

/**
 * Uma ou DUAS emoções em ordem ("rindo" ou ["rindo", "explicando"]).
 * Mais que duas viraria um pisca-pisca: fica nas duas primeiras válidas, sem repetir.
 */
export function limpaExpressoes(v, reacao = null) {
    const lista = (Array.isArray(v) ? v : [v]).map((x) => norm(x)).filter((x) => EXPRESSOES.includes(x));
    const unicas = [...new Set(lista)].slice(0, 2);
    if (unicas.length) return unicas;
    const daReacao = limpaExpressao(null, reacao);
    return daReacao ? [daReacao] : [];
}

/** Reações permitidas (as mesmas do WhatsApp, mais algumas de atendimento) */
export const REACOES = ["👍", "❤️", "😂", "😮", "🙏", "🎉", "🔥", "👏", "😊", "🙌"];

export function limpaReacao(v) {
    const r = String(v ?? "").replace(/️/g, "").trim();
    return REACOES.find((x) => x.replace(/️/g, "") === r) || null;
}

/**
 * Respostas prontas para o cliente tocar: no máximo 3, curtas, sem repetir,
 * sem preço inventado e sem copiar a fala do bot.
 */
export function limpaSugestoes(v, resposta = "") {
    if (!Array.isArray(v)) return [];
    const vistas = new Set();
    const fala = norm(resposta);
    return v
        .map((s) => String(s ?? "").replace(/\s+/g, " ").trim())
        .filter((s) => s.length >= 2 && s.length <= 40 && !/R\$|\d{2,}[,.]\d{2}/.test(s) && !/[<>{}[\]]/.test(s))
        .filter((s) => {
            const k = norm(s);
            if (vistas.has(k) || (k.length > 12 && fala.includes(k))) return false;
            vistas.add(k);
            return true;
        })
        .slice(0, 3);
}

/**
 * OPÇÕES DENTRO DA FRASE: a IA deixa um trecho da própria resposta clicável
 * com [[...]] ("Posso te levar ao [[Dave, que cria o seu agora]] ou
 * [[marcar uma conversa]]"). Tocar envia o trecho como resposta do cliente.
 * Canais sem botão (WhatsApp, site antigo) recebem o texto sem as marcas.
 */
const MARCA = /\[\[([^[\]\n]{1,80})\]\]/g;

export function semMarcas(texto) {
    return String(texto ?? "").replace(MARCA, (_, x) => x.trim());
}

export function opcoesNoTexto(texto) {
    return [...String(texto ?? "").matchAll(MARCA)].map((m) => m[1].trim());
}

/** No máximo 3 opções por fala, curtas e sem preço; o excesso vira texto comum */
export function limpaOpcoesNoTexto(texto) {
    let n = 0;
    return String(texto ?? "").replace(MARCA, (_, bruto) => {
        const x = bruto.replace(/\s+/g, " ").trim();
        if (n < 3 && x.length >= 2 && x.length <= 60 && !/R\$/.test(x)) {
            n++;
            return `[[${x}]]`;
        }
        return x;
    });
}
