/*
 * Mostra o resumo do dia sem enviar nada.
 *   npm run resumo                 → hoje, T.I.Sunami
 *   npm run resumo -- 2026-12-02   → outro dia
 *   npm run resumo -- 2026-12-02 outro-negocio
 */
import "dotenv/config";
import { getDatabase } from "../src/services/database.js";
import { LLMService } from "../src/services/llm.js";
import { lerDiario, montarDia, textoDoResumo } from "../src/services/resumo-do-dia.js";

const dia = process.argv[2] || new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const clientId = process.argv[3] || "tisunami";
const db = getDatabase();
await db.init?.();
const base = montarDia({ dia, clientId, linhas: lerDiario(dia), agendamentos: db.data.appointments || [] });
const silencio = console.log;
console.log = () => {};
const texto = await textoDoResumo({ ...base, nomeNegocio: clientId === "tisunami" ? "T.I.Sunami" : clientId, llm: new LLMService() });
console.log = silencio;
console.log("\n" + texto + "\n");
process.exit(0);
