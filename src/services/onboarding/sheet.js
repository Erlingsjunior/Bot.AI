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
        // dias com horário diferente: { 6: { abre: "09:00", fecha: "14:00" } }
        horario_excecoes: {},
        endereco: null,
        trabalha_sozinho: null,
        // cada profissional: { nome, faz?: [nomes dos serviços que faz; vazio = todos], horario? }
        profissionais: [],
        todas_fazem_tudo: null,
        // quem escolhe a profissional na hora de marcar: "cliente" · "livre" (o bot marca
        // com quem estiver livre e faz o serviço) · "dono" (o bot reserva e o dono distribui)
        escolha_profissional: null,
        // campo do resumo que o dono pediu para mudar sem dar o valor novo: o Dave pergunta de novo
        reabrir: null,
        pagamentos: [],
        exige_sinal: null,
        cancelamento: null,
        tom: null,
        faq: [],
        extras: {},
        proibicoes: null,
        // jeitos de se comportar que o dono pediu (no resumo ou no teste)
        instrucoes: [],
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

/** Como o Dave chama cada assunto quando o dono pede para mudar no resumo */
const O_QUE_MUDA = {
    empresa: "o nome do negócio",
    ramo: "o tipo do negócio",
    bot_nome: "o nome do assistente",
    whatsapp: "o WhatsApp do atendimento",
    itens: "os serviços e preços",
    horario: "o horário",
    endereco: "o endereço",
    profissionais: "a equipe (nomes de quem atende)",
    equipe_servicos: "quem faz cada serviço",
    escolha_profissional: "o jeito de marcar com a equipe",
    pagamentos: "as formas de pagamento",
    sinal: "o sinal",
    cancelamento: "a regra de cancelamento",
    tom: "o jeito de o assistente falar",
    faq: "as perguntas frequentes",
    avisos: "o WhatsApp dos avisos",
    dono_nome: "o seu nome",
    dono_email: "o seu e-mail",
};

/** Dias com horário diferente que ainda estão abertos: [[dia, {abre, fecha}], ...] */
function excecoesValidas(sheet) {
    return Object.entries(sheet.horario_excecoes || {})
        .map(([d, h]) => [Number(d), h])
        .filter(([d, h]) => sheet.dias.includes(d) && h?.abre && h?.fecha)
        .sort((a, b) => a[0] - b[0]);
}

/** A pessoa faz só parte dos serviços? (lista com todos = faz tudo) */
function fazSoAlguns(p, sheet) {
    return Boolean(p.faz?.length) && p.faz.length < (sheet.servicos?.length || 0);
}

/** Quem escolhe a profissional na hora de marcar (texto do resumo) */
export const ESCOLHAS = {
    cliente: "o cliente escolhe o profissional",
    livre: "o assistente marca com quem estiver livre e faz o serviço",
    dono: "o assistente reserva o horário e você decide quem atende",
};

/**
 * Campos do resumo que o dono pode pedir para mudar ("quero mudar o horário",
 * "você não sabe o nome das minhas atendentes"): a chave é a mesma do planejador.
 */
export const CAMPOS_DO_RESUMO = ["empresa", "ramo", "bot_nome", "whatsapp", "itens", "horario", "endereco", "profissionais", "equipe_servicos", "escolha_profissional", "pagamentos", "sinal", "cancelamento", "tom", "faq", "avisos", "dono_nome", "dono_email"];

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
    s.instrucoes ||= [];
    for (const i of [patch.instrucoes].flat()) {
        const t = String(i || "").trim().slice(0, 200);
        if (t && !s.instrucoes.some((x) => normalize(x) === normalize(t))) s.instrucoes.push(t);
    }
    if (s.instrucoes.length > 15) s.instrucoes = s.instrucoes.slice(-15);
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
    for (const k of ["vende_produtos", "trabalha_sozinho", "exige_sinal", "todas_fazem_tudo"]) {
        if (typeof patch[k] === "boolean") s[k] = patch[k];
    }
    if (ESCOLHAS[patch.escolha_profissional]) s.escolha_profissional = patch.escolha_profissional;
    // Dias/horário já anotados só mudam quando a pergunta é sobre eles (ou no
    // resumo): uma resposta solta a outra pergunta não sobrescreve a agenda.
    const scheduleQuestion = !currentField || /^horario/.test(currentField);
    if (!s.dias.length || scheduleQuestion) {
        if (Array.isArray(patch.dias) && patch.dias.length) {
            s.dias = [...new Set(patch.dias.map(Number).filter((d) => d >= 0 && d <= 6))].sort();
        }
        // horário diferente em alguns dias ("sábado só até 14h"): vira exceção e o resto da semana não muda
        const excecoes = Array.isArray(patch.horario_excecoes) ? patch.horario_excecoes : [];
        const fecha = patch.fecha === "24:00" ? "23:59" : patch.fecha;
        // a IA às vezes repete o horário da exceção em "abre"/"fecha": esse não vale para a semana toda
        const daExcecao = (campo, valor) => excecoes.some((ex) => ex?.[campo] === valor);
        if (isTime(patch.abre) && (!s.abre || (scheduleQuestion && !daExcecao("abre", patch.abre)))) s.abre = patch.abre;
        if (isTime(fecha) && (!s.fecha || (scheduleQuestion && !daExcecao("fecha", patch.fecha)))) s.fecha = fecha;
        s.horario_excecoes ||= {};
        for (const ex of excecoes) {
            const dias = (Array.isArray(ex?.dias) ? ex.dias : [ex?.dia]).map(Number).filter((d) => d >= 0 && d <= 6);
            for (const d of dias) {
                if (ex.fechado === true) {
                    s.dias = s.dias.filter((x) => x !== d);
                    delete s.horario_excecoes[d];
                    continue;
                }
                if (!s.dias.includes(d)) s.dias = [...s.dias, d].sort();
                const atual = s.horario_excecoes[d] || { abre: s.abre, fecha: s.fecha };
                const novo = {
                    abre: isTime(ex.abre) ? ex.abre : atual.abre,
                    fecha: isTime(ex.fecha) ? (ex.fecha === "24:00" ? "23:59" : ex.fecha) : atual.fecha,
                };
                if (novo.abre === s.abre && novo.fecha === s.fecha) delete s.horario_excecoes[d];
                else s.horario_excecoes[d] = novo;
            }
        }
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
        (patch.profissionais || []).map((p) => {
            const q = p?.nome && SELF.test(String(p.nome).trim()) ? { ...p, nome: OWNER_TOKEN } : { ...p };
            // "faz": só os serviços que existem na ficha (a IA não inventa serviço)
            if (Array.isArray(q.faz)) {
                const conhecidos = s.servicos.map((x) => x.nome);
                q.faz = [...new Set(q.faz.map((n) => conhecidos.find((c) => normalize(c) === normalize(n)) || conhecidos.find((c) => normalize(c).includes(normalize(n)) || normalize(n).includes(normalize(c)))).filter(Boolean))];
                if (!q.faz.length) delete q.faz;
            }
            return q;
        }),
        ["especialidade", "horario", "faz"]
    );
    if (s.profissionais.some((p) => p.faz?.length)) s.todas_fazem_tudo ??= false;
    // "tira a Ana", "não faço mais pé": remove pelo nome (serviço, produto ou profissional)
    for (const nome of Array.isArray(patch.remover) ? patch.remover : []) {
        const alvo = normalize(nome);
        if (!alvo) continue;
        for (const key of ["servicos", "produtos", "profissionais"]) s[key] = s[key].filter((x) => normalize(x.nome === OWNER_TOKEN ? "" : x.nome) !== alvo);
    }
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
        /*
         * EQUIPE, em três passos (antes: "tenho muitas profissionais" encerrava o
         * assunto sem nomes, e o bot não sabia com quem marcar):
         *   1. os NOMES de quem atende (ter equipe sem nomes NÃO conta como respondido);
         *   2. quem faz o quê (todas fazem tudo, ou alguma só alguns serviços);
         *   3. como marcar: a cliente escolhe, o bot pega quem estiver livre, ou o dono distribui.
         */
        const equipe = palpite.equipe;
        const temEquipe = sheet.trabalha_sozinho === false || equipe > 1;
        plan.push({
            key: "profissionais",
            done: sheet.trabalha_sozinho === true || sheet.profissionais.length > 0 || !!sheet.skipped.profissionais,
            topic: /equipe|profission|funcion|nome|sozinh|quem|barbeir|atend/i,
            goal: temEquipe
                ? `Ele já disse que tem equipe${equipe ? ` (${equipe} profissionais)` : ""}: NÃO pergunte se atende sozinho. Peça os NOMES de quem atende (e se ele mesmo também atende). Explique em meia frase que é para o assistente marcar com a pessoa certa.`
                : "Perguntar se ele atende sozinho ou se tem equipe (e os nomes de quem atende).",
            fallback: temEquipe
                ? `Para eu marcar com a pessoa certa: quais os nomes de quem atende${equipe ? ` (você comentou que são ${equipe} profissionais)` : ""}? Se você também atende, me fala.`
                : "Você atende sozinho(a) ou tem mais profissionais? Se tiver, quais os nomes?",
        });
        if (sheet.profissionais.length >= 2) {
            const servs = sheet.servicos.map((x) => x.nome);
            const nomes = sheet.profissionais.map((p) => professionalName(p, sheet));
            if (servs.length > 1) {
                plan.push({
                    key: "equipe_servicos",
                    done: sheet.todas_fazem_tudo !== null || sheet.profissionais.some((p) => p.faz?.length) || !!sheet.skipped.equipe_servicos,
                    topic: /servi[çc]o|faz|todas|todos|alguma|algum|cada|s[óo]/i,
                    goal: `Perguntar se todos da equipe (${nomes.join(", ")}) fazem todos os serviços (${servs.join(", ")}) ou se alguém faz só alguns. Dê um exemplo com um nome real da equipe.`,
                    fallback: `Todo mundo faz todos os serviços, ou alguém faz só alguns? Ex.: "${nomes.find((n) => n !== "Dono(a)") || nomes[0]} só faz ${servs[0]}".`,
                    sugestoes: ["Todos fazem tudo", "Tem quem faça só alguns"],
                });
            }
            plan.push({
                key: "escolha_profissional",
                done: !!sheet.escolha_profissional || !!sheet.skipped.escolha_profissional,
                topic: /escolh|livre|decid|marc|agend|prefer/i,
                goal: "Perguntar como o assistente deve marcar: (1) o cliente escolhe o profissional, (2) o assistente marca com quem estiver livre e faz o serviço, ou (3) o assistente reserva o horário e o dono decide quem atende. Uma pergunta só, com as 3 opções.",
                fallback: "Na hora de marcar, como prefere: o cliente escolhe com quem quer, o assistente marca com quem estiver livre, ou ele reserva o horário e você decide quem atende?",
                sugestoes: ["O cliente escolhe", "Quem estiver livre", "Eu decido quem atende"],
            });
        }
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
    // o dono pediu no resumo para mudar este campo: volta a ser perguntado
    const reaberto = sheet.reabrir && plan.find((f) => f.key === sheet.reabrir);
    if (reaberto) {
        reaberto.done = false;
        reaberto.goal = `O dono está revendo o resumo e pediu para mudar isto. NÃO pergunte do zero: o que já está anotado está no contexto; pergunte só o que muda. ${reaberto.goal}`;
        reaberto.fallback = `Claro! Como fica ${O_QUE_MUDA[reaberto.key] || "isso"}? Pode mandar só o que muda.`;
    }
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
    const excecoes = excecoesValidas(sheet);
    const normais = sheet.dias.filter((d) => !excecoes.some(([x]) => x === d));
    lines.push(
        `\n🕐 ${[
            normais.length ? `${normais.map((d) => DAY[d]).join(", ")}, das ${sheet.abre} às ${sheet.fecha}` : "",
            ...excecoes.map(([d, h]) => `${DAY[d]}, das ${h.abre} às ${h.fecha}`),
        ].filter(Boolean).join("; ")}`
    );
    if (sheet.endereco) lines.push(`📍 ${sheet.endereco}`);
    if (sheet.profissionais.length) {
        lines.push(`👥 Equipe: ${sheet.profissionais.map((p) => professionalName(p, sheet) + (fazSoAlguns(p, sheet) ? ` (só ${p.faz.join(", ")})` : "")).join(", ")}`);
        if (sheet.escolha_profissional) lines.push(`🗓️ Ao marcar: ${ESCOLHAS[sheet.escolha_profissional]}`);
    }
    lines.push(`💳 ${sheet.pagamentos.join(", ")}${sheet.exige_sinal ? " · exige sinal" : ""}`);
    if (sheet.cancelamento) lines.push(`⏱️ Regras: ${sheet.cancelamento}`);
    for (const [k, v] of Object.entries(sheet.extras)) {
        // já aparece estruturado acima (lista de produtos, equipe com quem faz o quê)
        if (k === "vendeProdutos" && sheet.produtos.length) continue;
        if (k === "profissionalPorServico" && sheet.profissionais.length) continue;
        // "Não" solto não diz nada: mostra junto a pergunta (sem os exemplos entre parênteses)
        const pergunta = (profileOf(sheet).perguntasExtras || []).find((e) => e.campo === k)?.pergunta?.replace(/\s*\([^)]*\)/g, "");
        lines.push(`ℹ️ ${pergunta ? `${pergunta} ${v}` : v}`);
    }
    lines.push(`💬 Tom: ${sheet.tom}`);
    if (sheet.instrucoes?.length) lines.push(`📝 Seus pedidos ao assistente:\n${sheet.instrucoes.map((i) => `• ${i}`).join("\n")}`);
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
    const services = sheet.servicos.map((s) => ({
        id: uid(s.nome),
        name: s.nome,
        category: "Serviços",
        price: Number(s.preco),
        duration: Number(s.duracao_min),
        ...(s.descricao ? { description: s.descricao } : {}),
    }));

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
            instructions: sheet.instrucoes?.length ? sheet.instrucoes : undefined,
            faq: [...sheet.faq, ...extrasFaq],
        },
        schedule: {
            hours: { start: sheet.abre, end: sheet.fecha },
            days: sheet.dias,
            interval: 30,
            // dias com horário diferente (ex.: sábado até 14h)
            ...(excecoesValidas(sheet).length
                ? { byDay: Object.fromEntries(excecoesValidas(sheet).map(([d, h]) => [d, { start: h.abre, end: h.fecha }])) }
                : {}),
        },
        services,
        products: sheet.produtos.map((p) => ({
            id: uid(p.nome),
            name: p.nome,
            price: Number(p.preco),
            ...(p.descricao ? { description: p.descricao } : {}),
            ...(p.categoria ? { category: p.categoria } : {}),
        })),
        professionals: sheet.profissionais.length
            ? (() => {
                  const mode = sheet.escolha_profissional || "cliente";
                  const idDoServico = (nome) => services.find((s) => normalize(s.name) === normalize(nome))?.id;
                  return {
                      enabled: true,
                      mode,
                      allowChoice: mode === "cliente",
                      list: sheet.profissionais.map((p) => ({
                          name: professionalName(p, sheet),
                          ...(p.especialidade ? { specialty: p.especialidade } : {}),
                          ...(p.horario ? { hours: p.horario } : {}),
                          // vazio = faz todos os serviços
                          ...(fazSoAlguns(p, sheet) ? { services: p.faz.map(idDoServico).filter(Boolean) } : {}),
                      })),
                  };
              })()
            : { enabled: false },
        upsell: { enabled: false },
        payments: { methods: sheet.pagamentos, requiresAdvance: sheet.exige_sinal === true },
        features: { reminder24h: true, cancellationRules: sheet.cancelamento || null },
    };
}
