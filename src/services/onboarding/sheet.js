import { detectProfile, loadProfiles, normalize } from "../branch-profiles.js";
import { PLANS, AUTOMATION_LIMITS, recommendPlan, firstPaymentBRL } from "../../config/plans.js";

/**
 * FICHA do onboarding: tudo que o Dave precisa saber para criar um bot de qualidade.
 *
 * O CÓDIGO decide o que falta e o que perguntar (planejador determinístico).
 * A IA só entende as respostas (extração) e escreve as mensagens (fala).
 * Assim o Dave nunca "esquece" uma pergunta nem inventa dados no resumo.
 */

const DAY = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

export function emptySheet(site = {}) {
    return {
        empresa: site.empresa || null,
        dificuldades: site.dificuldades || null,
        whatsapp: site.whatsapp ? onlyDigits(site.whatsapp) : null,
        ramo: null,
        bot_nome: null,
        dono_nome: site.dono_nome || null,
        dono_email: site.dono_email || null,
        servicos: [],
        produtos: [],
        vende_produtos: null,
        dias: [],
        abre: null,
        fecha: null,
        endereco: null,
        trabalha_sozinho: null,
        profissionais: [],
        pagamentos: [],
        exige_sinal: null,
        cancelamento: null,
        tom: null,
        faq: [],
        extras: {},
        proibicoes: null,
        aviso_telefone: site.aviso_telefone ? onlyDigits(site.aviso_telefone) : null,
        mensagens_dia: null,
        skipped: {},
        // PALPITES: o que o Dave deduziu (nome da empresa, texto do site) mas o dono
        // ainda não confirmou. Viram pergunta de confirmação, nunca dado definitivo.
        palpites: {},
        // MEMÓRIA: trechos importantes da conversa que não cabem em nenhum campo
        notas: [],
    };
}

/** Marca o próprio dono na equipe ("eu e o Léo") até sabermos o nome dele */
export const OWNER_TOKEN = "__dono__";

/** Nome exibido do profissional: o dono aparece pelo primeiro nome */
export function professionalName(p, sheet) {
    if (p.nome !== OWNER_TOKEN) return p.nome;
    const first = String(sheet.dono_nome || "").trim().split(/\s+/)[0];
    return first || "Dono(a)";
}

export function onlyDigits(v) {
    return String(v ?? "").replace(/\D/g, "");
}

const isTime = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || ""));
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const brl = (n) => `R$ ${Number(n).toFixed(2).replace(".", ",")}`;

/** Pedidos de "assistente genérico" não são negócio (evita IA de graça) */
const GENERIC_ASSISTANT = /\b(chatgpt|assistente geral|responder (qualquer|tudo)|qualquer (pergunta|assunto)|ia (geral|livre)|tirar qualquer d[uú]vida)\b/i;

/**
 * Ramo deduzido de um texto ("Barbearia do Mala" → "barbearia"): devolve a
 * palavra-chave do perfil que apareceu (a mais específica), ou null.
 */
const escapeRegex = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function guessBranch(text) {
    const t = normalize(text);
    let best = null;
    for (const profile of Object.values(loadProfiles())) {
        if (profile.id === "generico") continue;
        for (const ramo of profile.ramos || []) {
            const key = normalize(ramo);
            if (key && new RegExp(`\\b${escapeRegex(key)}`).test(t)) {
                if (!best || key.length > normalize(best).length) best = ramo;
            }
        }
    }
    return best;
}

/** Tópico de uma pergunta livre: as palavras de 5+ letras dela */
function topicFrom(pergunta) {
    const words = normalize(pergunta).match(/[a-z]{5,}/g) || [];
    return words.length ? new RegExp(words.map(escapeRegex).join("|"), "i") : null;
}

export function profileOf(sheet) {
    return detectProfile(sheet.ramo || sheet.palpites?.ramo || "");
}

/** O perfil vende produtos em vez de agendar serviços? */
function productBased(profile) {
    const dest = Object.values(profile.catalogos || {}).map((c) => c.destino);
    return dest.length > 0 && dest.every((d) => d === "products");
}

// ---------------------------------------------------------------- merge

/** Junta o que a IA extraiu da última resposta na ficha (sem apagar o que já existe) */
export function mergeSheet(sheet, patch = {}, currentField = null) {
    const s = structuredClone(sheet);
    s.palpites ||= {};
    s.notas ||= [];
    // memória: guarda trechos importantes sem repetir (no máximo 30)
    for (const nota of Array.isArray(patch.notas) ? patch.notas : []) {
        const n = String(nota || "").trim().slice(0, 200);
        if (n && !s.notas.some((x) => normalize(x) === normalize(n))) s.notas.push(n);
    }
    if (s.notas.length > 30) s.notas = s.notas.slice(-30);
    if (Number(patch.equipe_tamanho) > 1) s.palpites.equipe = Math.round(Number(patch.equipe_tamanho));
    const set = (k) => {
        if (patch[k] !== undefined && patch[k] !== null && patch[k] !== "") s[k] = patch[k];
    };
    for (const k of ["empresa", "ramo", "bot_nome", "dono_nome", "endereco", "cancelamento", "tom", "proibicoes"]) {
        if (typeof patch[k] === "string") patch[k] = patch[k].trim();
        set(k);
    }
    if (patch.dono_email) s.dono_email = String(patch.dono_email).trim().toLowerCase();
    if (patch.whatsapp) s.whatsapp = onlyDigits(patch.whatsapp);
    if (patch.aviso_telefone) s.aviso_telefone = onlyDigits(patch.aviso_telefone);
    if (patch.mensagens_dia != null && Number(patch.mensagens_dia) > 0) s.mensagens_dia = Math.round(Number(patch.mensagens_dia));
    for (const k of ["vende_produtos", "trabalha_sozinho", "exige_sinal"]) {
        if (typeof patch[k] === "boolean") s[k] = patch[k];
    }
    // Dias/horário já anotados só mudam quando a pergunta é sobre eles (ou no
    // resumo): uma resposta solta a outra pergunta não sobrescreve a agenda.
    const scheduleQuestion = !currentField || /^horario/.test(currentField);
    if (!s.dias.length || scheduleQuestion) {
        if (Array.isArray(patch.dias) && patch.dias.length) {
            s.dias = [...new Set(patch.dias.map(Number).filter((d) => d >= 0 && d <= 6))].sort();
        }
        const fecha = patch.fecha === "24:00" ? "23:59" : patch.fecha;
        if (isTime(patch.abre) && (!s.abre || scheduleQuestion)) s.abre = patch.abre;
        if (isTime(fecha) && (!s.fecha || scheduleQuestion)) s.fecha = fecha;
    }
    // Fecha à meia-noite ou de madrugada ("das 16h até 00h", "até as 2h"):
    // não é horário invertido, é depois da meia-noite.
    if (s.abre && s.fecha && toMin(s.fecha) <= toMin(s.abre) && toMin(s.fecha) <= 6 * 60) {
        if (s.fecha !== "00:00") s.extras.fechamento = `Fecha às ${s.fecha}, depois da meia-noite`;
        s.fecha = "23:59";
    }
    if (Array.isArray(patch.pagamentos) && patch.pagamentos.length) {
        s.pagamentos = [...new Set([...s.pagamentos, ...patch.pagamentos.map(String)])];
    }

    const mergeList = (key, items, fields) => {
        for (const it of items || []) {
            if (!it?.nome) continue;
            const name = String(it.nome).trim();
            const found = s[key].find((x) => normalize(x.nome) === normalize(name));
            const target = found || { nome: name };
            for (const f of fields) {
                if (it[f] !== undefined && it[f] !== null && it[f] !== "") target[f] = it[f];
            }
            if (!found) s[key].push(target);
        }
    };
    mergeList("servicos", patch.servicos, ["preco", "duracao_min", "descricao"]);
    mergeList("produtos", patch.produtos, ["preco", "descricao", "categoria"]);
    // "eu e o Léo": o "eu" é o próprio dono (nunca um profissional chamado "Eu")
    const SELF = /^(eu|eu mesm[oa]|eu propri[oa]|eu pr[óo]pri[oa]|o dono|a dona|dono|dona|voc[êe]|me|mim)$/i;
    mergeList(
        "profissionais",
        (patch.profissionais || []).map((p) => (p?.nome && SELF.test(String(p.nome).trim()) ? { ...p, nome: OWNER_TOKEN } : p)),
        ["especialidade", "horario"]
    );
    for (const f of patch.faq || []) {
        if (f?.pergunta && f?.resposta) s.faq.push({ pergunta: String(f.pergunta), resposta: String(f.resposta) });
    }
    if (patch.extras && typeof patch.extras === "object") {
        for (const [k, v] of Object.entries(patch.extras)) if (v) s.extras[k] = String(v);
    }
    // números vindos como texto
    for (const it of [...s.servicos, ...s.produtos]) {
        if (typeof it.preco === "string") it.preco = Number(it.preco.replace(/[^\d,.]/g, "").replace(",", ".")) || null;
        if (typeof it.duracao_min === "string") it.duracao_min = Number(it.duracao_min.replace(/\D/g, "")) || null;
    }
    if (patch.pular && currentField) s.skipped[currentField] = true;
    if (s.profissionais.length) s.trabalha_sozinho = false;
    return s;
}

// ---------------------------------------------------------------- planejador

/**
 * Campos na ordem em que o Dave pergunta. `goal` orienta a IA na escrita;
 * `fallback` é a pergunta pronta se a IA escrever algo fora do padrão.
 */
export function fieldPlan(sheet, channel = "site") {
    const profile = profileOf(sheet);
    const byProducts = productBased(profile);
    const catalogs = Object.entries(profile.catalogos || {});
    const catalogHint =
        channel === "site" && catalogs.length
            ? ` Se forem muitos itens (mais de 8), diga que ele pode baixar o modelo de planilha "${catalogs[0][1].titulo}" no site, preencher e enviar.`
            : "";
    const itemWord = byProducts ? "produtos" : "serviços";
    const palpite = sheet.palpites || {};
    const servCitados = (palpite.servicos || []).slice(0, 6).join(", ");
    const prodCitados = (palpite.produtos || []).slice(0, 6).join(", ");
    const citados = byProducts ? [servCitados, prodCitados].filter(Boolean).join(", ") : servCitados;

    const plan = [
        { key: "empresa", done: !!sheet.empresa, topic: /nome/i, goal: "Perguntar o nome da empresa/negócio.", fallback: "Qual é o nome do seu negócio?" },
        {
            key: "whatsapp",
            done: onlyDigits(sheet.whatsapp).length >= 10,
            topic: /whats|n[úu]mero|celular/i,
            goal: "Pedir o número de WhatsApp (com DDD) em que o bot vai atender os clientes.",
            fallback: "Em qual número de WhatsApp (com DDD) o bot vai atender seus clientes?",
        },
        palpite.ramo
            ? {
                  key: "ramo",
                  done: !!sheet.ramo,
                  palpite: { campo: "ramo", valor: palpite.ramo },
                  topic: /ramo|tipo|neg[oó]cio|certo|mesmo|confirm/i,
                  goal: `Pelo nome ("${sheet.empresa}") parece ser ${palpite.ramo}. NÃO pergunte o ramo do zero: só confirme, de um jeito natural (ex.: "${sheet.empresa}: é ${palpite.ramo} mesmo, certo?").`,
                  fallback: `${sheet.empresa ? `${sheet.empresa}: ` : ""}é ${palpite.ramo} mesmo, certo?`,
              }
            : { key: "ramo", done: !!sheet.ramo, topic: /ramo|tipo|neg[oó]cio|segmento|faz|trabalha/i, goal: "Perguntar qual é o ramo/tipo do negócio (ex.: barbearia, pizzaria, clínica, loja).", fallback: "Qual é o ramo do seu negócio?" },
        { key: "bot_nome", done: !!sheet.bot_nome, topic: /nome/i, goal: "Perguntar que nome ele quer dar ao assistente virtual (dê 2 sugestões curtas).", fallback: "Que nome você quer dar ao seu assistente virtual?" },
        {
            key: "itens",
            done: sheet.servicos.length + sheet.produtos.length > 0,
            topic: /servi[çc]o|produto|pre[çc]o|card[áa]pio|cat[áa]logo|oferece|vende|quanto/i,
            goal: `Pedir a lista de ${itemWord} que ele oferece, com preço${byProducts ? "" : " e duração"} de cada um.${citados ? ` Ele já comentou: ${citados}. Cite isso e peça os preços${byProducts ? "" : " e as durações"}, em vez de perguntar do zero.` : ""}${!byProducts && prodCitados ? ` Ele também vende produtos (${prodCitados}): produto NÃO tem duração, só preço; pode pedir os preços deles junto.` : ""}${catalogHint}`,
            fallback: citados
                ? `Você comentou ${citados}. Me passa o preço${byProducts ? "" : " e quanto tempo leva"} de cada um?`
                : !byProducts && prodCitados
                  ? `Quais serviços você oferece, com o preço e o tempo de cada um? Se quiser, já manda o preço de ${prodCitados} também.`
                  : `Quais ${itemWord} você oferece? Pode mandar com o preço${byProducts ? "" : " e a duração"} de cada um.`,
        },
    ];

    const incomplete = sheet.servicos.find((s) => s.preco == null || !(s.duracao_min > 0));
    if (incomplete) {
        const semPreco = incomplete.preco == null;
        const semTempo = !(incomplete.duracao_min > 0);
        const falta = [semPreco ? "o preço" : null, semTempo ? "quanto tempo leva" : null].filter(Boolean).join(" e ");
        const outros = sheet.servicos.filter((x) => x !== incomplete && (x.preco == null || !(x.duracao_min > 0))).map((x) => x.nome);
        plan.push({
            key: `item:${incomplete.nome}`,
            done: false,
            topic: new RegExp(escapeRegex(normalize(incomplete.nome).split(/\s+/)[0]), "i"),
            goal: `Perguntar ${falta} de "${incomplete.nome}".${outros.length ? ` Aproveite e peça o mesmo de ${outros.join(", ")} na mesma pergunta.` : ""}`,
            fallback: !semPreco && semTempo && outros.length
                ? `Quanto tempo leva cada um: ${[incomplete.nome, ...outros].join(", ")}?`
                : semPreco && semTempo
                  ? `E "${incomplete.nome}": qual o preço e quanto tempo leva?`
                  : semPreco
                    ? `Qual o preço de "${incomplete.nome}"?`
                    : `E "${incomplete.nome}": quanto tempo leva?`,
        });
    }
    const productNoPrice = sheet.produtos.find((p) => p.preco == null);
    if (productNoPrice) {
        plan.push({ key: `produto:${productNoPrice.nome}`, done: false, topic: new RegExp(escapeRegex(normalize(productNoPrice.nome).split(/\s+/)[0]), "i"), goal: `Perguntar o preço de "${productNoPrice.nome}".`, fallback: `Qual o preço de "${productNoPrice.nome}"?` });
    }

    plan.push(
        {
            key: "horario",
            done: sheet.dias.length > 0 && !!sheet.abre && !!sheet.fecha,
            topic: /dia|hor[áa]rio|abre|funciona|atend/i,
            goal: "Perguntar os dias da semana e o horário de funcionamento (abre e fecha).",
            fallback: "Quais dias e em que horário vocês atendem?",
        },
        {
            key: "endereco",
            done: !!sheet.endereco || !!sheet.skipped.endereco,
            topic: /endere[çc]o|onde|local|rua|fica/i,
            goal: "Perguntar o endereço completo (ou se atende online/a domicílio).",
            fallback: "Qual o endereço? (Se for online ou a domicílio, me avise.)",
        }
    );
    if (!byProducts) {
        const equipe = palpite.equipe;
        plan.push({
            key: "profissionais",
            done: sheet.trabalha_sozinho !== null || sheet.profissionais.length > 0 || !!sheet.skipped.profissionais,
            topic: /equipe|profission|funcion|nome|sozinh|quem|barbeir|atend/i,
            goal: equipe
                ? `Ele já disse que são ${equipe} profissionais: NÃO pergunte se atende sozinho. Peça os nomes de quem atende e, se não for o horário da casa, quando cada um atende.`
                : "Perguntar se ele atende sozinho ou se tem equipe (e os nomes de quem atende).",
            fallback: equipe
                ? `Você comentou que são ${equipe} profissionais: quais os nomes deles? Se algum atende em horário diferente, me conta também.`
                : "Você atende sozinho(a) ou tem mais profissionais? Se tiver, quais os nomes?",
        });
    }
    plan.push(
        { key: "pagamentos", done: sheet.pagamentos.length > 0, topic: /pag|pix|cart[ãa]o|dinheiro/i, goal: "Perguntar as formas de pagamento aceitas.", fallback: "Quais formas de pagamento vocês aceitam?" },
        {
            key: "sinal",
            done: sheet.exige_sinal !== null || byProducts,
            topic: /sinal|antecip|adiant|confirmar/i,
            goal: "Perguntar se exige sinal/pagamento antecipado para confirmar.",
            fallback: "Vocês cobram algum sinal antecipado para confirmar o horário?",
        },
        {
            key: "cancelamento",
            done: !!sheet.cancelamento || !!sheet.skipped.cancelamento,
            topic: /cancel|atras|desmarc|troca|devolu|regra/i,
            goal: `Perguntar se há regra de atraso, cancelamento${byProducts ? " ou troca/devolução" : ""} (pode responder que não tem).`,
            fallback: "Tem alguma regra de atraso ou cancelamento? (Se não tiver, tudo bem.)",
        }
    );
    for (const ex of profile.perguntasExtras || []) {
        plan.push({
            key: `extra:${ex.campo}`,
            done: !!sheet.extras[ex.campo] || !!sheet.skipped[`extra:${ex.campo}`],
            goal: `Perguntar: ${ex.pergunta} (Motivo, se ajudar: ${ex.porque})`,
            fallback: ex.pergunta,
            extra: ex.campo,
            topic: topicFrom(ex.pergunta),
        });
    }
    plan.push(
        {
            key: "tom",
            done: !!sheet.tom,
            topic: /formal|descontra|jeito|tom|falar|emoji|conversar/i,
            goal: "Perguntar como o bot deve conversar com os clientes (mais formal ou descontraído, com ou sem emojis).",
            fallback: "Como o bot deve falar com seus clientes: mais formal ou descontraído?",
        },
        {
            key: "faq",
            done: sheet.faq.length > 0 || !!sheet.skipped.faq,
            topic: /pergunt|d[úu]vida/i,
            goal: "Pedir as 2 ou 3 dúvidas que os clientes mais perguntam, com as respostas.",
            fallback: "Quais as 2 ou 3 perguntas que seus clientes mais fazem? Me mande com as respostas.",
        },
        {
            key: "volume",
            done: sheet.mensagens_dia > 0 || !!sheet.skipped.volume,
            topic: /mensag|quant|dia/i,
            goal: "Perguntar, mais ou menos, quantas mensagens de clientes ele recebe por dia no WhatsApp (serve para indicar o plano certo).",
            fallback: "Mais ou menos quantas mensagens de clientes você recebe por dia no WhatsApp?",
        },
        {
            key: "avisos",
            done: onlyDigits(sheet.aviso_telefone).length >= 10 || !!sheet.skipped.avisos,
            topic: /whats|n[úu]mero|celular|aviso|contato|e-?mail/i,
            goal: "Perguntar para qual WhatsApp (com DDD) enviar os avisos quando um cliente pedir para falar com uma pessoa (pode ser o número pessoal dele).",
            fallback: "Quando um cliente pedir para falar com uma pessoa, para qual WhatsApp (com DDD) eu mando o aviso? Pode ser o seu pessoal.",
        },
        { key: "dono_nome", done: !!sheet.dono_nome, topic: /nome/i, goal: "Pedir o nome completo do dono (para o cadastro).", fallback: "Para o cadastro: qual o seu nome completo?" },
        {
            key: "dono_email",
            done: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(sheet.dono_email || ""),
            topic: /e-?mail/i,
            goal: "Pedir o e-mail do dono (para o cadastro e avisos).",
            fallback: "E qual o seu melhor e-mail?",
        }
    );
    return plan;
}

/** Problemas de coerência que o Dave precisa esclarecer antes de seguir */
export function sheetProblems(sheet) {
    const problems = [];
    const texts = [sheet.ramo, ...sheet.servicos.map((s) => s.nome)].filter(Boolean).join(" ");
    if (GENERIC_ASSISTANT.test(texts)) {
        problems.push({
            key: "generico",
            goal: "Explicar com gentileza que o BotAí cria assistentes de atendimento para um negócio real (serviços, produtos, agenda) e não assistentes gerais. Perguntar qual é o negócio e o que ele oferece aos clientes.",
            fallback: "O BotAí cria assistentes de atendimento para negócios. Qual é o seu negócio e o que você oferece aos clientes?",
            reset: ["ramo", "servicos"],
        });
    }
    if (sheet.abre && sheet.fecha && toMin(sheet.abre) >= toMin(sheet.fecha)) {
        problems.push({
            key: "horario-invertido",
            goal: `Confirmar o horário: anotei que abre ${sheet.abre} e fecha ${sheet.fecha}, o que não fecha a conta. Pedir o horário correto.`,
            fallback: `Anotei que abre ${sheet.abre} e fecha ${sheet.fecha}. Pode confirmar o horário certo?`,
            reset: ["abre", "fecha"],
        });
    }
    for (const s of sheet.servicos) {
        if (s.duracao_min > 600) {
            problems.push({
                key: "duracao",
                goal: `Confirmar a duração de "${s.nome}": anotei ${s.duracao_min} minutos, parece muito.`,
                fallback: `"${s.nome}" leva mesmo ${s.duracao_min} minutos?`,
                resetItem: s.nome,
            });
            break;
        }
    }
    if (sheet.dono_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(sheet.dono_email)) {
        problems.push({ key: "email", goal: `O e-mail "${sheet.dono_email}" parece incompleto. Pedir de novo.`, fallback: "Esse e-mail parece incompleto. Pode mandar de novo?", reset: ["dono_email"] });
    }
    return problems;
}

/**
 * Sinais de que o negócio passa do que o automático entrega bem.
 * O Dave NÃO recua: oferece o Premium e gera um card de lead.
 * @param {string[]} ownerTexts mensagens do dono (para sinais como "integração com ERP")
 */
export function premiumSignals(sheet, ownerTexts = []) {
    const L = AUTOMATION_LIMITS;
    const reasons = [];
    const items = sheet.servicos.length + sheet.produtos.length;
    if (items > L.maxItems) reasons.push(`catálogo com ${items} itens`);
    if (sheet.faq.length > L.maxFaq) reasons.push(`${sheet.faq.length} perguntas frequentes`);
    if (sheet.profissionais.length > L.maxProfessionals) reasons.push(`equipe de ${sheet.profissionais.length} profissionais`);
    if (sheet.mensagens_dia > L.maxMessagesPerDay) reasons.push(`cerca de ${sheet.mensagens_dia} mensagens por dia`);
    const text = [sheet.dificuldades, ...ownerTexts].filter(Boolean).join(" ");
    const m = text.match(L.complexSignals);
    if (m) reasons.push(`necessidade de "${m[0]}"`);
    return reasons;
}

export function planFor(sheet) {
    const id = recommendPlan({
        items: sheet.servicos.length + sheet.produtos.length,
        professionals: sheet.profissionais.length || 1,
        messagesPerDay: sheet.mensagens_dia || 0,
    });
    return { id, ...PLANS[id] };
}

/** Próximo passo: um problema a esclarecer, um campo a perguntar, ou o resumo */
export function nextStep(sheet, channel = "site") {
    const problem = sheetProblems(sheet)[0];
    if (problem) return { type: "problema", ...problem };
    const field = fieldPlan(sheet, channel).find((f) => !f.done);
    if (field) return { type: "pergunta", ...field };
    return { type: "resumo" };
}

export function progress(sheet, channel = "site") {
    const plan = fieldPlan(sheet, channel);
    const done = plan.filter((f) => f.done).length;
    return { done, total: plan.length, pct: Math.round((done / plan.length) * 100) };
}

// ---------------------------------------------------------------- resumo e geração

/** Resumo montado pelo CÓDIGO (sem IA): o dono aprova exatamente o que será usado */
export function buildSummary(sheet) {
    const lines = [];
    lines.push(`📋 *Resumo do seu assistente*`);
    lines.push(`🏢 ${sheet.empresa} (${sheet.ramo})`);
    lines.push(`🤖 Nome do assistente: ${sheet.bot_nome}`);
    lines.push(`📱 WhatsApp: ${sheet.whatsapp}`);
    if (sheet.servicos.length) {
        lines.push(`\n✂️ *Serviços*`);
        for (const s of sheet.servicos.slice(0, 20)) lines.push(`• ${s.nome}: ${brl(s.preco)} (${s.duracao_min} min)`);
        if (sheet.servicos.length > 20) lines.push(`• ... e mais ${sheet.servicos.length - 20}`);
    }
    if (sheet.produtos.length) {
        lines.push(`\n🛍️ *Produtos*`);
        for (const p of sheet.produtos.slice(0, 20)) lines.push(`• ${p.nome}: ${brl(p.preco)}`);
        if (sheet.produtos.length > 20) lines.push(`• ... e mais ${sheet.produtos.length - 20}`);
    }
    lines.push(`\n🕐 ${sheet.dias.map((d) => DAY[d]).join(", ")}, das ${sheet.abre} às ${sheet.fecha}`);
    if (sheet.endereco) lines.push(`📍 ${sheet.endereco}`);
    if (sheet.profissionais.length) lines.push(`👥 Equipe: ${sheet.profissionais.map((p) => professionalName(p, sheet)).join(", ")}`);
    lines.push(`💳 ${sheet.pagamentos.join(", ")}${sheet.exige_sinal ? " · exige sinal" : ""}`);
    if (sheet.cancelamento) lines.push(`⏱️ Regras: ${sheet.cancelamento}`);
    for (const [k, v] of Object.entries(sheet.extras)) lines.push(`ℹ️ ${v}`);
    lines.push(`💬 Tom: ${sheet.tom}`);
    if (sheet.aviso_telefone) lines.push(`🔔 Avisos de atendimento humano: ${sheet.aviso_telefone}`);
    const plan = planFor(sheet);
    if (plan.priceBRL) {
        lines.push(`
💰 Plano indicado: *${plan.name}* — R$ ${plan.priceBRL.toFixed(2).replace(".", ",")}/mês (7 dias grátis; o 1º PIX é proporcional: R$ ${firstPaymentBRL(plan).toFixed(2).replace(".", ",")})`);
    }
    if (sheet.faq.length) lines.push(`❓ ${sheet.faq.length} pergunta(s) frequente(s) cadastrada(s)`);
    lines.push(`\nEstá tudo certo? Se quiser mudar algo, é só me dizer o quê.`);
    return lines.join("\n");
}

function slug(text) {
    return normalize(text).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "item";
}

/** Converte a ficha aprovada no JSON do cliente (o mesmo formato dos bots manuais) */
export function sheetToClientConfig(sheet) {
    const profile = profileOf(sheet);
    const id = `${slug(sheet.empresa)}-${onlyDigits(sheet.whatsapp)}`;
    const formal = /formal|s[ée]ri/i.test(sheet.tom || "");
    const extrasFaq = (profile.perguntasExtras || [])
        .filter((ex) => sheet.extras[ex.campo])
        .map((ex) => ({ pergunta: ex.pergunta, resposta: sheet.extras[ex.campo] }));
    const ids = new Set();
    const uid = (name) => {
        let base = slug(name);
        let v = base;
        for (let n = 2; ids.has(v); n++) v = `${base}-${n}`;
        ids.add(v);
        return v;
    };

    return {
        id,
        active: true,
        createdBy: "dave",
        profile: profile.id,
        owner: { name: sheet.dono_nome, email: sheet.dono_email, phone: sheet.aviso_telefone || null },
        trial: { enabled: true },
        plan: { id: planFor(sheet).id },
        handoff: { phone: sheet.aviso_telefone || null },
        business: {
            name: sheet.empresa,
            type: sheet.ramo,
            category: profile.nome,
            phone: onlyDigits(sheet.whatsapp),
            address: sheet.endereco || "Não informado",
        },
        ai: {
            name: sheet.bot_nome,
            personality: sheet.tom,
            greeting: formal
                ? `Olá! Sou ${sheet.bot_nome}, assistente virtual de ${sheet.empresa}. Como posso ajudar?`
                : `Oi! Aqui é ${sheet.bot_nome}, de ${sheet.empresa} 😊 Como posso te ajudar?`,
            terms: profile.termos,
            focus: sheet.dificuldades || null,
            restrictions: sheet.proibicoes || null,
            faq: [...sheet.faq, ...extrasFaq],
        },
        schedule: {
            hours: { start: sheet.abre, end: sheet.fecha },
            days: sheet.dias,
            interval: 30,
        },
        services: sheet.servicos.map((s) => ({
            id: uid(s.nome),
            name: s.nome,
            category: "Serviços",
            price: Number(s.preco),
            duration: Number(s.duracao_min),
            ...(s.descricao ? { description: s.descricao } : {}),
        })),
        products: sheet.produtos.map((p) => ({
            id: uid(p.nome),
            name: p.nome,
            price: Number(p.preco),
            ...(p.descricao ? { description: p.descricao } : {}),
            ...(p.categoria ? { category: p.categoria } : {}),
        })),
        professionals: sheet.profissionais.length
            ? { enabled: true, allowChoice: true, list: sheet.profissionais.map((p) => ({ name: professionalName(p, sheet), ...(p.especialidade ? { specialty: p.especialidade } : {}) })) }
            : { enabled: false },
        upsell: { enabled: false },
        payments: { methods: sheet.pagamentos, requiresAdvance: sheet.exige_sinal === true },
        features: { reminder24h: true, cancellationRules: sheet.cancelamento || null },
    };
}
