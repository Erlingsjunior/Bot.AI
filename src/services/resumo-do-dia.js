import fs from "fs";
import { DIARIO_CHAT, registraNoDiario } from "./avisos.js";

const FUSO = "America/Sao_Paulo";
const diaDe = (quando) => new Date(quando).toLocaleDateString("sv-SE", { timeZone: FUSO }); // AAAA-MM-DD

const RE_EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const RE_TELEFONE = /(?:\+?55\s*)?\(?\d{2}\)?\s*9?\d{4}[\s.-]?\d{4}/g;

/** Linhas do diário (data/chat-ao-vivo.jsonl) de um dia, no horário de Brasília */
export function lerDiario(dia, arquivo = DIARIO_CHAT) {
    if (!fs.existsSync(arquivo)) return [];
    return fs
        .readFileSync(arquivo, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => {
            try {
                return JSON.parse(l);
            } catch {
                return null;
            }
        })
        .filter((x) => x && diaDe(x.quando) === dia);
}

/**
 * Junta o dia: quem conversou, contatos deixados (e-mail e telefone) e
 * reuniões marcadas. Sem IA: só fatos.
 */
export function montarDia({ dia, clientId, linhas, agendamentos }) {
    const conversas = new Map();
    for (const x of linhas) {
        if (x.tipo || x.bot !== clientId) continue;
        const c = conversas.get(x.sessao) || { sessao: x.sessao, inicio: x.quando, falas: [], emails: new Set(), telefones: new Set() };
        c.falas.push({ cliente: x.pergunta, bot: (x.respostas || []).join(" ") });
        for (const e of String(x.pergunta).match(RE_EMAIL) || []) c.emails.add(e.toLowerCase());
        for (const t of String(x.pergunta).match(RE_TELEFONE) || []) c.telefones.add(t.replace(/\D/g, ""));
        conversas.set(x.sessao, c);
    }
    const marcadas = agendamentos.filter((a) => a.clientId === clientId && a.createdAt && diaDe(a.createdAt) === dia);
    return { dia, conversas: [...conversas.values()], marcadas };
}

/** Uma linha por visitante, escrita pela IA; se a IA falhar, a primeira pergunta */
async function resumirConversa(llm, c) {
    const fallback = `"${String(c.falas[0]?.cliente || "").slice(0, 90)}"`;
    if (!llm) return fallback;
    const transcricao = c.falas.map((f) => `CLIENTE: ${f.cliente}\nATENDENTE: ${f.bot}`).join("\n").slice(-3000);
    const r = await llm
        .chat(
            [
                { role: "system", content: "Resuma esta conversa de atendimento em UMA linha curta (máx. 20 palavras), em português: quem é (nome, se disse), o que quer e como terminou. Sem inventar." },
                { role: "user", content: transcricao },
            ],
            { maxTokens: 80, temperature: 0.2, reasoningEffort: "none" }
        )
        .catch(() => null);
    const t = String(r?.content || "").trim().split("\n")[0];
    return r && !r.error && t ? t : fallback;
}

export async function textoDoResumo({ dia, conversas, marcadas, nomeNegocio, llm }) {
    const [a, m, d] = dia.split("-");
    const linhas = [`📊 RESUMO DO DIA · ${nomeNegocio} · ${d}/${m}/${a}`, ""];

    linhas.push(`💬 ${conversas.length} conversa(s) no chat`);
    for (const c of conversas.slice(0, 15)) {
        const hora = new Date(c.inicio).toLocaleTimeString("pt-BR", { timeZone: FUSO, hour: "2-digit", minute: "2-digit" });
        linhas.push(`• ${hora} — ${await resumirConversa(llm, c)}`);
    }
    if (conversas.length > 15) linhas.push(`• … e mais ${conversas.length - 15}`);

    const contatos = conversas.flatMap((c) => [...c.emails, ...[...c.telefones].map((t) => `📱 ${t}`)]);
    linhas.push("", `📇 Contatos deixados: ${contatos.length ? "" : "nenhum"}`);
    for (const x of contatos) linhas.push(`• ${x.startsWith("📱") ? x : `✉️ ${x}`}`);

    linhas.push("", `📅 Reuniões marcadas hoje: ${marcadas.length || "nenhuma"}`);
    for (const ag of marcadas) {
        const [aa, mm, dd] = String(ag.data).split("-");
        linhas.push(`• ${ag.nome} · ${ag.telefone} · ${dd}/${mm}/${aa} às ${ag.hora}`);
    }
    return linhas.join("\n");
}

/** Monta e entrega o resumo: WhatsApp do dono (quando houver) e o monitor */
export async function enviarResumoDoDia({ db, llm, whatsapp, clientId, nomeNegocio, telefone, dia = diaDe(new Date()) }) {
    const base = montarDia({ dia, clientId, linhas: lerDiario(dia), agendamentos: db.data.appointments || [] });
    const texto = await textoDoResumo({ ...base, nomeNegocio, llm });
    let enviado = false;
    if (telefone && whatsapp) enviado = !!(await whatsapp.send(telefone, texto).catch(() => null))?.success;
    await registraNoDiario({ tipo: "resumo", bot: clientId, aviso: texto });
    console.log(`📊 Resumo do dia ${dia} (${clientId})${enviado ? ` enviado para ${telefone}` : " gerado (sem WhatsApp de avisos)"}`);
    return { texto, enviado };
}

/** Relógio: confere a cada 5 min e envia uma vez por dia na RESUMO_HORA (Brasília) */
export function agendarResumoDiario(enviar, hora = Number(process.env.RESUMO_HORA ?? 20)) {
    let ultimoDia = null;
    const tique = async () => {
        const agora = new Date();
        const h = Number(agora.toLocaleString("en-US", { timeZone: FUSO, hour: "2-digit", hour12: false }));
        const dia = diaDe(agora);
        if (h === hora && ultimoDia !== dia) {
            ultimoDia = dia;
            await enviar(dia).catch((e) => console.error("❌ resumo do dia:", e.message));
        }
    };
    return setInterval(tique, 5 * 60 * 1000);
}
