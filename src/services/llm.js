import OpenAI from "openai";
import "dotenv/config";

const client = new OpenAI({
    baseURL: process.env.LM_STUDIO_URL,
    apiKey: "lm-studio",
});

export class LLMService {
    constructor() {
        this.model = process.env.LM_STUDIO_MODEL;
    }

    /**
     * Envia mensagens para a IA e recebe resposta
     */
    async chat(messages, options = {}) {
        try {
            console.log(`🤖 Enviando ${messages.length} mensagens para IA...`);

            const startTime = Date.now();

            // "none" desliga o raciocínio interno do modelo: ~7x mais rápido
            // no atendimento (medido com scripts/benchmark-llm.js). O Dave pode
            // pedir outro nível via options.reasoningEffort.
            const reasoning = options.reasoningEffort ?? process.env.LLM_REASONING_EFFORT;
            const thinking = reasoning && reasoning !== "none";

            const completion = await client.chat.completions.create({
                model: this.model,
                messages,
                temperature: options.temperature ?? 0.3,
                // com raciocínio ligado, o "pensamento" consome tokens antes da resposta
                max_tokens: (options.maxTokens || 600) + (thinking ? 2000 : 0),
                top_p: 0.9,
                stream: false,
                ...(reasoning ? { reasoning_effort: reasoning } : {}),
            });

            const response = (completion.choices[0].message.content || "")
                .replace(/<think>[\s\S]*?<\/think>/gi, "")
                .trim();
            const usage = completion.usage || {};
            const tokens = usage.total_tokens || 0;
            const timeMs = Date.now() - startTime;

            console.log(`✅ Resposta recebida (${tokens} tokens, ${timeMs}ms)`);

            return {
                content: response,
                tokens,
                promptTokens: usage.prompt_tokens || 0,
                completionTokens: usage.completion_tokens || 0,
                timeMs,
                finishReason: completion.choices[0].finish_reason,
            };
        } catch (error) {
            console.error("❌ Erro no LLM:", error.message);

            // Retorna mensagem de erro amigável
            return {
                content: "Desculpe, tive um problema técnico. Pode repetir?",
                error: true,
                errorMessage: error.message,
            };
        }
    }

    /**
     * Extrai dados estruturados da conversa
     */
    async extract(messages, options = {}) {
        try {
            console.log("🔍 Extraindo dados estruturados...");

            const response = await this.chat(messages, {
                temperature: 0.1,
                maxTokens: options.maxTokens || 1500,
                reasoningEffort: options.reasoningEffort,
            });

            if (response.error) {
                return null;
            }

            // Tentar encontrar JSON na resposta
            const jsonMatch = response.content.match(/\{[\s\S]*\}/);

            if (!jsonMatch) {
                console.warn("⚠️  Não encontrou JSON na resposta");
                console.log("Resposta completa:", response.content);
                return null;
            }

            const extracted = JSON.parse(jsonMatch[0]);
            console.log(
                "✅ Dados extraídos:",
                JSON.stringify(extracted, null, 2)
            );

            return extracted;
        } catch (error) {
            console.error("❌ Erro na extração:", error.message);
            return null;
        }
    }

    /**
     * Testa conexão com LM Studio
     */
    async testConnection() {
        try {
            console.log("🔌 Testando conexão com LM Studio...");

            const response = await this.chat([
                { role: "user", content: "Responda apenas: OK" },
            ]);

            if (response.error) {
                console.error("❌ LM Studio não está respondendo");
                return false;
            }

            console.log("✅ LM Studio conectado e funcionando!");
            return true;
        } catch (error) {
            console.error("❌ Erro ao testar conexão:", error.message);
            return false;
        }
    }

    /**
     * Retorna estatísticas do último uso
     */
    getStats() {
        return {
            model: this.model,
            endpoint: process.env.LM_STUDIO_URL,
        };
    }
}
