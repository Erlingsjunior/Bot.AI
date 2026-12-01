import "./setup.js";
import os from "os";
import path from "path";
import fs from "fs/promises";
import { Database } from "../src/services/database.js";

/**
 * Cria um banco isolado num arquivo temporário (nunca toca o data/db.json real)
 */
export async function createTempDb() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "botai-test-"));
    const db = new Database(path.join(dir, "db.json"));
    await db.init();
    return db;
}

/**
 * LLM falso: devolve respostas programadas, sem precisar do LM Studio
 */
export class FakeLLM {
    constructor({ chatReplies = [], extractions = [] } = {}) {
        this.chatReplies = [...chatReplies];
        this.extractions = [...extractions];
        this.calls = [];
    }
    async testConnection() {
        return true;
    }
    async chat(messages) {
        this.calls.push(messages);
        const content = this.chatReplies.length ? this.chatReplies.shift() : "Ok! 😊";
        return { content, tokens: 1 };
    }
    async extract() {
        return this.extractions.length ? this.extractions.shift() : null;
    }
}

/**
 * WhatsApp falso: só guarda o que seria enviado
 */
export class FakeWhatsApp {
    constructor() {
        this.sent = [];
    }
    async send(phone, message) {
        this.sent.push({ phone, message });
        return { success: true };
    }
    last() {
        return this.sent[this.sent.length - 1];
    }
}

/**
 * Próxima data (YYYY-MM-DD) que cai num dia útil (seg–sex)
 */
export function nextWeekday() {
    const d = new Date();
    do {
        d.setDate(d.getDate() + 1);
    } while (d.getDay() === 0 || d.getDay() === 6);
    return d.toISOString().split("T")[0];
}
