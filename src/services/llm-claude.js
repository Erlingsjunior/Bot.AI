import Anthropic from "@anthropic-ai/sdk";

/**
 * Reserva final: API do Claude (Anthropic).
 * Só existe se ANTHROPIC_API_KEY estiver no .env (nunca no código).
 * Modelo padrão: Claude Haiku 5.5 (rápido e barato para conversa).
 */
export const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-haiku-5-5";

let client = null;
export function claudeAvailable() {
    return Boolean(process.env.ANTHROPIC_API_KEY);
}
function getClient() {
    if (!client) {
        client = new Anthropic({
            timeout: Number(process.env.CLAUDE_TIMEOUT_MS || 30000),
            maxRetries: 1,
        });
    }
    return client;
}

/**
 * Converte o formato de mensagens do projeto (estilo OpenAI) para o do Claude:
 * todas as mensagens "system" viram o prompt de sistema, e mensagens seguidas
 * do mesmo papel são juntadas (a conversa precisa começar pelo usuário).
 */
export function toClaudeMessages(messages) {
    const system = [];
    const turns = [];
    for (const m of messages) {
        const text = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
        if (m.role === "system") {
            system.push(text);
            continue;
        }
        const role = m.role === "assistant" ? "assistant" : "user";
        const last = turns[turns.length - 1];
        if (last && last.role === role) last.content += "\n\n" + text;
        else turns.push({ role, content: text });
    }
    if (turns.length === 0 || turns[0].role !== "user") turns.unshift({ role: "user", content: "(início da conversa)" });
    // a última fala precisa ser do usuário (o Claude não aceita "continuar" a fala dele)
    if (turns[turns.length - 1].role !== "user") turns.push({ role: "user", content: "(continue)" });
    return { system: system.join("\n\n"), messages: turns };
}

/**
 * Chama o Claude e devolve no mesmo formato do restante do LLMService.
 * reasoningEffort "none"/ausente = sem raciocínio (resposta mais rápida).
 */
export async function claudeChat(messages, { maxTokens = 600, reasoningEffort } = {}) {
    const { system, messages: turns } = toClaudeMessages(messages);
    const thinkingOn = reasoningEffort && reasoningEffort !== "none";
    const effort = ["low", "medium", "high"].includes(reasoningEffort) ? reasoningEffort : "low";

    const response = await getClient().messages.create({
        model: CLAUDE_MODEL,
        // com raciocínio ligado, o "pensamento" também consome tokens
        max_tokens: maxTokens + (thinkingOn ? 2000 : 0),
        // prompt de sistema fixo no começo: fica em cache e sai mais barato
        system: system ? [{ type: "text", text: system, cache_control: { type: "ephemeral" } }] : undefined,
        messages: turns,
        ...(thinkingOn
            ? { thinking: { type: "adaptive" }, output_config: { effort } }
            : { thinking: { type: "disabled" } }),
    });

    if (response.stop_reason === "refusal") {
        throw new Error(`Claude recusou a mensagem (${response.stop_details?.category || "sem categoria"})`);
    }
    const content = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("")
        .trim();
    const u = response.usage || {};
    return {
        content,
        promptTokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
        completionTokens: u.output_tokens || 0,
        cachedTokens: u.cache_read_input_tokens || 0,
        finishReason: response.stop_reason === "max_tokens" ? "length" : "stop",
    };
}
