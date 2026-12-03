import OpenAI from "openai";
import "dotenv/config";
import { llmQueue, fitToContext, isContextError, QueueFullError, QUEUE_LIMITS } from "./llm-queue.js";
import { claudeAvailable, claudeChat, CLAUDE_MODEL } from "./llm-claude.js";

/**
 * Ordem de tentativa dos modelos (LLM_ORDER no .env):
 *   local  = LM Studio na máquina (grátis)
 *   nvidia = reserva gratuita na nuvem (LLM_FALLBACK_*)
 *   claude = API da Anthropic (ANTHROPIC_API_KEY), a última rede de segurança
 * Ex.: LLM_ORDER=claude usa só o Claude (máquina desligada).
 */
const ORDER = (process.env.LLM_ORDER || "local,nvidia,claude")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);

const client = new OpenAI({
    baseURL: process.env.LM_STUDIO_URL,
    apiKey: process.env.LM_STUDIO_KEY || "lm-studio", // outro servidor compatível (ex.: comparar modelos)
    // se a máquina estiver lenta ou desligada, desiste rápido e passa para a reserva
    maxRetries: 0,
});

/**
 * Chamada ao modelo local com corte rápido:
 * se não começar a responder em LLM_LOCAL_FIRST_TOKEN_MS (padrão 2 s),
 * desiste e a cadeia passa para a reserva. Depois que começou, tem até
 * LLM_LOCAL_TIMEOUT_MS (padrão 20 s) para terminar.
 */
const LOCAL_FIRST_TOKEN_MS = Number(process.env.LLM_LOCAL_FIRST_TOKEN_MS || 2000);
const LOCAL_TOTAL_MS = Number(process.env.LLM_LOCAL_TIMEOUT_MS || 20000);
async function localStream(params) {
    const controller = new AbortController();
    let started = false;
    const firstTimer = setTimeout(() => {
        if (!started) controller.abort(new Error(`modelo local não começou a responder em ${LOCAL_FIRST_TOKEN_MS} ms`));
    }, LOCAL_FIRST_TOKEN_MS);
    const totalTimer = setTimeout(
        () => controller.abort(new Error(`modelo local passou de ${LOCAL_TOTAL_MS} ms`)),
        LOCAL_TOTAL_MS
    );
    try {
        const stream = await client.chat.completions.create(
            { ...params, stream: true, stream_options: { include_usage: true } },
            { signal: controller.signal }
        );
        let content = "";
        let finish = null;
        let usage = null;
        for await (const chunk of stream) {
            const d = chunk.choices?.[0]?.delta || {};
            if (d.content || d.reasoning_content) started = true; // o modelo está vivo
            if (d.content) content += d.content;
            if (chunk.choices?.[0]?.finish_reason) finish = chunk.choices[0].finish_reason;
            if (chunk.usage) usage = chunk.usage;
        }
        // o corte pode encerrar o stream sem erro: resposta vazia NUNCA conta como sucesso
        if (controller.signal.aborted) throw controller.signal.reason || new Error("modelo local interrompido");
        if (!content.trim()) throw new Error("modelo local devolveu resposta vazia");
        return { choices: [{ message: { content }, finish_reason: finish }], usage: usage || {} };
    } catch (error) {
        throw controller.signal.aborted && controller.signal.reason ? controller.signal.reason : error;
    } finally {
        clearTimeout(firstTimer);
        clearTimeout(totalTimer);
    }
}

/**
 * Reserva na nuvem (opcional): qualquer API compatível com OpenAI.
 * Só entra quando o modelo local não responde (PC desligado, LM Studio fechado).
 * A chave fica SÓ no .env (LLM_FALLBACK_KEY), nunca no código.
 */
const fallback =
    process.env.LLM_FALLBACK_URL && process.env.LLM_FALLBACK_KEY && process.env.LLM_FALLBACK_MODEL
        ? {
              client: new OpenAI({
                  baseURL: process.env.LLM_FALLBACK_URL,
                  apiKey: process.env.LLM_FALLBACK_KEY,
                  timeout: Number(process.env.LLM_FALLBACK_TIMEOUT_MS || 20000),
                  maxRetries: 0, // 429 da NVIDIA: não insiste, passa para o próximo
              }),
              model: process.env.LLM_FALLBACK_MODEL,
          }
        : null;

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

            // com raciocínio ligado, o "pensamento" consome tokens antes da resposta
            const maxTokens = (options.maxTokens || 600) + (thinking ? 2000 : 0);

            // Proteção de memória: corta histórico antigo se não couber no contexto
            const fitted = fitToContext(messages, maxTokens);
            if (fitted.trimmed) console.log(`✂️  ${fitted.trimmed} mensagem(ns) antiga(s) fora do contexto`);

            const request = {
                messages: fitted.messages,
                temperature: options.temperature ?? 0.3,
                max_tokens: maxTokens,
                top_p: 0.9,
                stream: false,
            };

            const fallbackReasoning = process.env.LLM_FALLBACK_REASONING || "low";
            const tentativas = {
                // Fila: espera a vez em vez de sobrecarregar o modelo local
                local: () =>
                    llmQueue.run(async () => {
                        try {
                            return await localStream({
                                ...request,
                                model: this.model,
                                ...(reasoning ? { reasoning_effort: reasoning } : {}),
                            });
                        } catch (error) {
                            if (!isContextError(error)) throw error;
                            // Contexto estourou mesmo assim: tenta de novo com metade do espaço
                            const menor = fitToContext(messages, maxTokens, Math.floor(QUEUE_LIMITS.contextPerSlot * 0.6));
                            console.warn(`⚠️  Contexto estourou; nova tentativa com ${menor.messages.length} mensagens`);
                            return await localStream({
                                ...request,
                                messages: menor.messages,
                                model: this.model,
                                ...(reasoning ? { reasoning_effort: reasoning } : {}),
                            });
                        }
                    }),
                nvidia: fallback
                    ? () =>
                          fallback.client.chat.completions.create({
                              ...request,
                              model: fallback.model,
                              // o raciocínio da reserva também consome tokens: dá folga
                              max_tokens: (options.maxTokens || 600) + (fallbackReasoning !== "none" ? 2000 : 0),
                              reasoning_effort: fallbackReasoning,
                          })
                    : null,
                claude: claudeAvailable()
                    ? async () => {
                          const r = await claudeChat(fitted.messages, {
                              maxTokens: options.maxTokens || 600,
                              reasoningEffort: reasoning,
                          });
                          return {
                              choices: [{ message: { content: r.content }, finish_reason: r.finishReason }],
                              usage: {
                                  prompt_tokens: r.promptTokens,
                                  completion_tokens: r.completionTokens,
                                  total_tokens: r.promptTokens + r.completionTokens,
                                  cached_tokens: r.cachedTokens,
                              },
                          };
                      }
                    : null,
            };
            const nomes = { local: this.model, nvidia: fallback?.model, claude: CLAUDE_MODEL };

            let completion = null;
            let provider = null;
            let lastError = null;
            for (const nome of ORDER) {
                const tentar = tentativas[nome];
                if (!tentar) continue;
                try {
                    completion = await tentar();
                    provider = nome;
                    break;
                } catch (error) {
                    lastError = error;
                    // fila lotada é proteção da máquina local: tenta a nuvem mesmo assim
                    console.warn(`⚠️  ${nome} (${nomes[nome]}) falhou: ${error.message}`);
                }
            }
            if (!completion) throw lastError || new Error("Nenhum modelo configurado (LLM_ORDER)");
            if (provider !== ORDER[0]) console.log(`↪️  Respondido pela reserva: ${provider} (${nomes[provider]})`);

            const response = (completion.choices[0].message.content || "")
                .replace(/<think>[\s\S]*?<\/think>/gi, "")
                .trim();
            const usage = completion.usage || {};
            const tokens = usage.total_tokens || 0;
            const timeMs = Date.now() - startTime;

            console.log(`✅ Resposta recebida via ${provider} (${tokens} tokens, ${timeMs}ms)`);

            return {
                content: response,
                tokens,
                promptTokens: usage.prompt_tokens || 0,
                completionTokens: usage.completion_tokens || 0,
                cachedTokens: usage.cached_tokens || 0,
                timeMs,
                provider,
                finishReason: completion.choices[0].finish_reason,
            };
        } catch (error) {
            console.error("❌ Erro no LLM:", error.message, JSON.stringify(llmQueue.snapshot()));

            // Mensagem educada: fila lotada é diferente de falha
            return {
                content:
                    error instanceof QueueFullError
                        ? "Estou atendendo muita gente agora 😅 Me manda sua mensagem de novo em um minutinho?"
                        : "Opa, tive uma instabilidade rápida aqui. Pode mandar de novo?",
                error: true,
                errorMessage: error.message,
                queueFull: error instanceof QueueFullError,
            };
        }
    }

    /**
     * Extrai dados estruturados da conversa
     */
    async extract(messages, options = {}) {
        try {
            console.log("🔍 Extraindo dados estruturados...");

            const response = await this.chat(asTranscript(messages), {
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

/**
 * Extração lê a conversa como DOCUMENTO, nunca como diálogo a continuar.
 * Se a lista termina com uma fala do bot, o Claude entende isso como o começo
 * da própria resposta e CONTINUA a conversa em vez de devolver o JSON
 * (foi assim que o agendamento da Laura, em 02/12/2026, sumiu).
 */
export function asTranscript(messages) {
    const system = messages.filter((m) => m.role === "system");
    const dialog = messages.filter((m) => m.role !== "system");
    if (!dialog.length || dialog[dialog.length - 1].role === "user" && dialog.length === 1) return messages;
    const text = dialog
        .map((m) => `${m.role === "user" ? "CLIENTE" : "ATENDENTE"}: ${String(m.content)}`)
        .join("\n");
    return [
        ...system,
        { role: "user", content: `CONVERSA PARA ANALISAR:\n${text}\n\nDevolva SOMENTE o JSON pedido, sem texto antes ou depois.` },
    ];
}
