import { LLMService } from "../services/llm.js";
import { getDatabase } from "../services/database.js";
import { WhatsAppService } from "../services/whatsapp.js";
import { DaveEngine } from "../services/onboarding/dave.js";

/**
 * Onboarding pelo WhatsApp: adaptador fino sobre o DaveEngine
 * (o mesmo motor usado pelo site).
 */
export class OnboardingController {
    constructor({ db = getDatabase(), llm = new LLMService(), whatsapp = new WhatsAppService() } = {}) {
        this.db = db;
        this.llm = llm;
        this.whatsapp = whatsapp;
        this.dave = new DaveEngine({ db, llm, whatsapp });
        this.initialized = false;
    }

    async init() {
        if (this.initialized) return;
        await this.db.init();
        if (!(await this.llm.testConnection())) {
            throw new Error("LM Studio não está respondendo!");
        }
        this.initialized = true;
        console.log("✅ OnboardingController (Dave) pronto!\n");
    }

    async processOnboarding(phone, text) {
        try {
            if (!this.initialized) await this.init();
            const reply = await this.dave.whatsapp(phone, text);
            await this.whatsapp.send(phone, reply);
        } catch (error) {
            console.error("❌ Erro no onboarding:", error);
            await this.whatsapp.send(phone, "Desculpe, tive um problema. Pode tentar novamente?");
        }
    }
}
