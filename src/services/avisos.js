import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

/** Diário que o monitor (npm run monitor) acompanha ao vivo */
export const DIARIO_CHAT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "data", "chat-ao-vivo.jsonl");

export function registraNoDiario(item, arquivo = DIARIO_CHAT) {
    return fs.promises
        .appendFile(arquivo, JSON.stringify({ quando: new Date().toISOString(), ...item }) + "\n")
        .catch((e) => console.warn("⚠️  diário do chat:", e.message));
}

export function textoDoAviso({ businessName, nome, telefone, servicos, dataTexto, hora }) {
    return [
        `📅 NOVO AGENDAMENTO · ${businessName}`,
        `👤 ${nome} · 📱 ${telefone}`,
        `📋 ${servicos}`,
        `🗓️ ${dataTexto} às ${hora}`,
        "Marcado pelo bot agora.",
    ].join("\n");
}

/**
 * Todo agendamento feito pelo bot AVISA o dono: aparece em destaque no monitor
 * (com alerta sonoro) e vai para o WhatsApp de avisos do negócio, quando houver.
 */
export async function avisaAgendamento({ clientId, businessName, agendamento, notifyPhone, whatsapp, arquivo }) {
    const texto = textoDoAviso({ businessName, ...agendamento });
    await registraNoDiario({ tipo: "agendamento", bot: clientId, aviso: texto }, arquivo);
    let enviado = false;
    if (notifyPhone && whatsapp) {
        const r = await whatsapp.send(notifyPhone, texto).catch(() => null);
        enviado = !!r?.success;
    }
    console.log(`🔔 Aviso de agendamento${enviado ? ` enviado para ${notifyPhone}` : " no monitor (sem WhatsApp de avisos)"}`);
    return { texto, enviado };
}

/**
 * Para onde vão os avisos do dono. O telefone pessoal fica no .env (fora do Git):
 *   AVISOS_TELEFONE_TISUNAMI=5511999999999
 * Na falta dele, vale o telefone de avisos do JSON do negócio.
 */
export function telefoneDeAvisos(clientId, config = {}) {
    const chave = `AVISOS_TELEFONE_${String(clientId).toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
    return process.env[chave] || config.handoff?.phone || config.owner?.phone || null;
}
