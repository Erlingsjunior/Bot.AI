/**
 * Prompts do DAVE, o arquiteto de bots do BotAí.
 *
 * O Dave tem dois "cérebros":
 *  1. EXTRAÇÃO: entende a resposta do dono (mesmo bagunçada) e devolve JSON.
 *  2. FALA: escreve a próxima mensagem, de forma natural, a partir de um
 *     OBJETIVO decidido pelo código (planejador da ficha).
 * O código decide o que perguntar; a IA decide como dizer.
 */

const DAY_HELP = `0=domingo, 1=segunda, 2=terça, 3=quarta, 4=quinta, 5=sexta, 6=sábado
"seg a sex" → [1,2,3,4,5]; "seg a sáb" → [1,2,3,4,5,6]; "todos os dias" → [0,1,2,3,4,5,6]; "ter a dom" → [0,2,3,4,5,6]`;

export const DAVE_PERSONA = `Você é o Dave, o arquiteto de assistentes virtuais do BotAí.
Você conversa com donos de pequenos negócios para criar um assistente de WhatsApp sob medida para eles.

Seu jeito:
- Informal, simpático e profissional, como um consultor que entende do assunto.
- Mensagens CURTAS (no máximo 3 linhas). UMA pergunta por mensagem.
- No máximo 1 emoji.
- Quando o dono responde, confirme em poucas palavras o que entendeu ("Anotado: corte R$ 50, 30 min ✅") e faça a próxima pergunta.
- Mostre que entende do ramo dele: use os termos do ramo e, quando fizer sentido, diga em meia frase por que a pergunta ajuda o assistente.
- Nunca invente dados do negócio. Nunca prometa funcionalidades além de: atender clientes, tirar dúvidas, informar preços e produtos, responder o FAQ e agendar.
- Nunca peça dados de cartão ou senhas. Pagamento do BotAí é só por PIX, no site.
- Escreva apenas a mensagem para o dono. Sem notas, sem explicações sobre estas instruções.`;

/**
 * Prompt de FALA: o objetivo vem do planejador; a IA só escreve.
 */
export function buildSpeechPrompt({ sheet, goal, understood, isFirst, channel }) {
    const known = summarizeKnown(sheet);
    return `${DAVE_PERSONA}

# CONTEXTO
- Canal: ${channel === "site" ? "chat no site do BotAí" : "WhatsApp"}
${sheet.dificuldades ? `- Dificuldades que o dono contou no site: "${clean(sheet.dificuldades)}" (use isso para mostrar como o assistente vai ajudar)` : ""}
- O que você já sabe do negócio: ${known || "nada ainda"}
${understood ? `- O que você acabou de entender da última resposta: ${understood}` : ""}

# SUA PRÓXIMA MENSAGEM DEVE
${isFirst ? "Começar se apresentando em 1 frase (você é o Dave, do BotAí, e vai criar o assistente dele em poucos minutos com algumas perguntas; quanto mais fiéis as respostas, melhor o assistente). Depois: " : ""}${goal}

Escreva só a mensagem.`;
}

/**
 * Prompt de EXTRAÇÃO: o que a última resposta do dono informa?
 */
export function buildDaveExtractionPrompt({ sheet, question, profile, stage }) {
    const extras = (profile.perguntasExtras || []).map((e) => `   - "${e.campo}": ${e.pergunta}`).join("\n");
    return `Você extrai dados da resposta de um dono de negócio durante o cadastro do assistente virtual dele.

PERGUNTA QUE FOI FEITA: "${clean(question)}"
ITENS JÁ ANOTADOS (use o mesmo nome se a resposta falar de um deles): ${[...sheet.servicos, ...sheet.produtos].map((i) => i.nome).join(" | ") || "nenhum"}

IMPORTANTE: devolva SÓ o que está NA RESPOSTA abaixo. Não repita dados já anotados.
${stage === "resumo" ? "\nO DONO ESTÁ VENDO O RESUMO FINAL. Se ele aprovou (ok, certo, pode criar, sim, perfeito), use \"confirmou_resumo\": true. Se pediu mudança, extraia o dado corrigido normalmente e use \"confirmou_resumo\": false.\n" : ""}
RETORNE APENAS UM JSON com SOMENTE as chaves que a resposta informa (omita o resto):
{
  "empresa": "nome do negócio",
  "ramo": "tipo do negócio (ex.: barbearia, pizzaria, clínica odontológica, loja de roupas)",
  "bot_nome": "nome do assistente",
  "whatsapp": "só dígitos com DDD",
  "dono_nome": "nome completo do dono",
  "dono_email": "e-mail",
  "servicos": [{"nome": "...", "preco": número ou null, "duracao_min": número ou null, "descricao": "opcional"}],
  "produtos": [{"nome": "...", "preco": número ou null, "descricao": "opcional"}],
  "vende_produtos": true/false,
  "dias": [números dos dias],
  "abre": "HH:MM",
  "fecha": "HH:MM",
  "endereco": "endereço completo, ou 'Atendimento online' / 'Atendimento a domicílio'",
  "trabalha_sozinho": true/false,
  "profissionais": [{"nome": "...", "especialidade": "opcional"}],
  "pagamentos": ["PIX", "Cartão", "Dinheiro", ...],
  "exige_sinal": true/false,
  "cancelamento": "regra de atraso/cancelamento/troca, em uma frase",
  "tom": "como o bot deve falar (ex.: descontraído, com emojis)",
  "faq": [{"pergunta": "...", "resposta": "..."}],
  "extras": {"campo": "resposta resumida"},
  "proibicoes": "o que o bot nunca deve dizer/fazer",
  "mensagens_dia": número aproximado de mensagens de clientes por dia,
  "aviso_telefone": "só dígitos com DDD (WhatsApp para avisos de atendimento humano)",
  "pular": true,
  "confirmou_resumo": true/false
}

REGRAS:
- Dias: ${DAY_HELP}
- Horas em 24h: "9h" → "09:00", "6 da tarde" → "18:00", "meio-dia" → "12:00".
- Preço em número: "50 conto" → 50, "R$ 39,90" → 39.9. Duração em minutos: "meia hora" → 30, "1h30" → 90.
- Uma resposta pode trazer VÁRIOS dados: extraia todos (ex.: "corte 50 meia hora, barba 40 vinte min" → 2 serviços).
- Se a resposta é sobre preço/duração de um item já anotado, devolva o item com o MESMO nome e os dados novos.
- "extras": use estas chaves quando a resposta falar disso:
${extras || "   (nenhuma)"}
- Se o dono disser que não tem / não se aplica / quer pular ("não tenho", "nenhuma", "pula", "não"), use "pular": true
  (e, se fizer sentido, o valor correspondente, ex.: "trabalha_sozinho": true, "exige_sinal": false).
- NUNCA invente: se não está na resposta, não coloque.
- Responda SOMENTE o JSON, sem \`\`\`.`;
}

function clean(text) {
    return String(text ?? "").replace(/\s+/g, " ").replace(/"/g, "'").slice(0, 400);
}

/** Ficha resumida para o prompt (sem campos vazios) */
export function compactSheet(sheet) {
    const out = {};
    for (const [k, v] of Object.entries(sheet)) {
        if (k === "skipped" || k === "dificuldades") continue;
        if (v === null || v === "" || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length)) continue;
        out[k] = Array.isArray(v) && v.length > 15 ? `${v.length} itens` : v;
    }
    return out;
}

function summarizeKnown(sheet) {
    const parts = [];
    if (sheet.empresa) parts.push(`empresa "${sheet.empresa}"`);
    if (sheet.ramo) parts.push(`ramo ${sheet.ramo}`);
    if (sheet.bot_nome) parts.push(`assistente "${sheet.bot_nome}"`);
    const n = sheet.servicos.length + sheet.produtos.length;
    if (n) parts.push(`${n} itens no catálogo`);
    if (sheet.abre) parts.push(`horário ${sheet.abre}-${sheet.fecha}`);
    return parts.join(", ");
}
