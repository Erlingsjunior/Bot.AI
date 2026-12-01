/**
 * Simulação REAL de onboarding: o Dave (Gemma) entrevista donos fictícios
 * interpretados por outra chamada da IA, que responde de forma natural a partir
 * de um perfil secreto. No fim, compara a ficha montada com a verdade.
 *
 * Uso: node scripts/simular-onboarding.js [barbearia|pizzaria|psicologa]
 */
import "dotenv/config";
import os from "os";
import path from "path";
import fs from "fs/promises";
import { LLMService } from "../src/services/llm.js";
import { Database } from "../src/services/database.js";
import { DaveEngine } from "../src/services/onboarding/dave.js";
import { normalize } from "../src/services/branch-profiles.js";

const realLog = console.log;
for (const k of ["log", "warn", "error", "info"]) console[k] = () => {};
const out = (...a) => realLog(...a);

const PERSONAS = {
    barbearia: {
        site: { empresa: "Barbearia do Zé", whatsapp: "11977776666", dificuldades: "Fico cortando cabelo e não consigo responder o WhatsApp, perco cliente" },
        jeito: "Você é o Zé, barbeiro, 45 anos. Responde de forma simples e direta, às vezes com gíria ('mano', 'conto'). Responde tudo certinho.",
        fatos: `- Ramo: barbearia
- Quer que o bot se chame "Bruno"
- Serviços: corte masculino R$ 45 (30 min); barba R$ 35 (20 min); corte + barba R$ 70 (50 min); pezinho R$ 15 (10 min)
- Abre de terça a sábado, das 9h às 19h. Domingo e segunda fechado.
- Endereço: Rua das Palmeiras, 120 - Vila Mariana, São Paulo
- Trabalha com mais um barbeiro, o Léo. Os dois fazem tudo.
- Aceita PIX, dinheiro e cartão. Não cobra sinal.
- Tolerância de 10 minutos de atraso, depois perde a vez.
- Vende pomada modeladora (R$ 39,90) e óleo para barba (R$ 29,90)
- Não atende a domicílio. Nenhum serviço precisa de avaliação.
- Bot descontraído, pode usar emoji.
- Dúvidas comuns: "tem estacionamento?" → "Não, mas tem vaga na rua"; "aceita cartão?" → "Sim, débito e crédito"
- Nome: José Carlos Pereira; e-mail: ze.barbearia@gmail.com`,
        truth: {
            ramo: "barbearia",
            bot_nome: "Bruno",
            dias: [2, 3, 4, 5, 6],
            abre: "09:00",
            fecha: "19:00",
            servicos: { "corte masculino": [45, 30], barba: [35, 20], "corte + barba": [70, 50], pezinho: [15, 10] },
            profissionais: ["Léo"],
            pagamentos: ["pix", "dinheiro", "cartao"],
            exige_sinal: false,
            dono_email: "ze.barbearia@gmail.com",
        },
    },
    pizzaria: {
        site: { empresa: "Pizzaria Bella Napoli", whatsapp: "21988887777", dificuldades: "Muita gente pergunta o cardápio e os preços no WhatsApp e eu não dou conta" },
        jeito: "Você é o Marcos, dono de pizzaria. Está com pressa: responde curto, às vezes só 'sim', 'não', 'pode ser'. Se o Dave falar em planilha, diga 'vou mandar a planilha' (o sistema envia).",
        fatos: `- Ramo: pizzaria
- Bot: "Bella"
- Cardápio: vai mandar por planilha
- Abre todos os dias, das 18h às 23h30
- Endereço: Av. Atlântica, 500 - Copacabana, Rio de Janeiro
- Faz entrega: taxa R$ 8, até 5 km
- Aceita reserva de mesa até 10 pessoas
- Tem broto, média e grande
- Pagamento: PIX, cartão, dinheiro. Sem sinal.
- Pedido mínimo para entrega: R$ 40, entrega em uns 50 minutos
- Tem 2 pizzas vegetarianas, nada sem glúten
- Bot simpático e rápido
- Dúvida comum: "tem rodízio?" → "Não, só à la carte"
- Regra: reserva segura 15 minutos
- Nome: Marcos Vinícius Souza; e-mail: marcos@bellanapoli.com.br`,
        planilha: {
            catalogo: "cardapio",
            csv: `item;ingredientes;categoria;preco_broto;preco_media;preco_grande
Margherita;Molho, mussarela, tomate e manjericão;Salgadas;35,00;49,00;62,00
Calabresa;Molho, mussarela, calabresa e cebola;Salgadas;36,00;51,00;64,00
Quatro queijos;Mussarela, provolone, parmesão e gorgonzola;Salgadas;;56,00;72,00
Vegetariana;Molho, mussarela, brócolis, palmito e milho;Salgadas;;52,00;66,00
Chocolate;Chocolate ao leite e morango;Doces;;48,00;60,00
Refrigerante 2L;Coca, Guaraná;Bebidas;;;14,00
`,
        },
        truth: {
            ramo: "pizzaria",
            bot_nome: "Bella",
            dias: [0, 1, 2, 3, 4, 5, 6],
            abre: "18:00",
            fecha: "23:30",
            produtosMin: 13,
            pagamentos: ["pix", "cartao", "dinheiro"],
            dono_email: "marcos@bellanapoli.com.br",
        },
    },
    psicologa: {
        site: { empresa: "Consultório Dra. Helena Duarte", whatsapp: "31966665555", dificuldades: "Perco tempo marcando e remarcando sessões, e as pessoas perguntam se atendo convênio" },
        jeito: "Você é a Dra. Helena, psicóloga. Educada e formal, às vezes dá respostas longas e explica demais.",
        fatos: `- Ramo: psicologia clínica (psicóloga)
- Bot: "Assistente da Dra. Helena"
- Serviços: primeira sessão (avaliação) R$ 250, 60 min; sessão individual R$ 200, 50 min; terapia de casal R$ 320, 80 min
- Atende segunda a sexta, 8h às 18h
- Endereço: Rua da Bahia, 1500, sala 803 - Centro, Belo Horizonte. Também atende online.
- Atende sozinha.
- Pagamento: PIX e transferência. Cobra 50% de sinal para a primeira sessão.
- Cancelamento com menos de 24h é cobrado.
- Abordagem: TCC (terapia cognitivo-comportamental)
- Não atende convênio, só particular, mas emite recibo para reembolso
- Primeira consulta é a avaliação de 60 min
- Precisa de nome completo e data de nascimento
- Não atende urgências: em crise, orientar CVV (188) ou SAMU (192)
- Bot formal e acolhedor, sem emojis
- Dúvidas: "atende online?" → "Sim, por videochamada"; "emite recibo?" → "Sim, para reembolso do plano"
- Nome: Helena Duarte Ribeiro; e-mail: contato@drahelena.com.br`,
        truth: {
            ramo: "psic",
            dias: [1, 2, 3, 4, 5],
            abre: "08:00",
            fecha: "18:00",
            servicos: { "primeira sessao": [250, 60], "sessao individual": [200, 50], "terapia de casal": [320, 80] },
            exige_sinal: true,
            pagamentos: ["pix"],
            dono_email: "contato@drahelena.com.br",
        },
    },
};

async function ownerReply(llm, persona, transcript) {
    const r = await llm.chat(
        [
            {
                role: "system",
                content: `Você está fazendo o papel de um DONO DE NEGÓCIO conversando com o Dave, um sistema que cria assistentes virtuais.
${persona.jeito}

SEUS DADOS (responda só o que for perguntado, com suas palavras, sem inventar nada além disto):
${persona.fatos}

Responda SOMENTE a última pergunta do Dave, como uma mensagem de WhatsApp. Se o Dave mostrar um resumo e estiver tudo certo, responda "tá certo, pode criar". Se algo estiver errado no resumo, diga o que corrigir.`,
            },
            ...transcript.slice(-8).map((m) => ({ role: m.role === "dave" ? "user" : "assistant", content: m.text })),
        ],
        { temperature: 0.4, maxTokens: 300, reasoningEffort: "none" }
    );
    return r.content.trim();
}

function score(sheet, truth) {
    const checks = [];
    const ok = (name, pass, detail = "") => checks.push({ name, pass, detail });
    const norm = (s) => normalize(s).replace(/[^a-z0-9+ ]/g, "");
    if (truth.ramo) ok("ramo", norm(sheet.ramo).includes(norm(truth.ramo)), sheet.ramo);
    if (truth.bot_nome) ok("nome do bot", norm(sheet.bot_nome) === norm(truth.bot_nome), sheet.bot_nome);
    ok("dias", JSON.stringify(sheet.dias) === JSON.stringify(truth.dias), JSON.stringify(sheet.dias));
    ok("horário", sheet.abre === truth.abre && sheet.fecha === truth.fecha, `${sheet.abre}-${sheet.fecha}`);
    if (truth.servicos) {
        for (const [name, [price, dur]] of Object.entries(truth.servicos)) {
            const s =
                sheet.servicos.find((x) => norm(x.nome) === norm(name)) ||
                sheet.servicos.find((x) => norm(x.nome).includes(norm(name)) || norm(name).includes(norm(x.nome)));
            ok(`serviço ${name}`, !!s && Number(s.preco) === price && Number(s.duracao_min) === dur, s ? `R$ ${s.preco}, ${s.duracao_min}min` : "não encontrado");
        }
    }
    if (truth.produtosMin) ok("cardápio importado", sheet.produtos.length >= truth.produtosMin, `${sheet.produtos.length} itens`);
    if (truth.profissionais) ok("equipe", truth.profissionais.every((p) => sheet.profissionais.some((x) => norm(x.nome).includes(norm(p)))), JSON.stringify(sheet.profissionais.map((p) => p.nome)));
    if (truth.pagamentos) {
        const got = norm(sheet.pagamentos.join(" "));
        ok("pagamentos", truth.pagamentos.every((p) => got.includes(p)), sheet.pagamentos.join(", "));
    }
    if (truth.exige_sinal !== undefined) ok("sinal", sheet.exige_sinal === truth.exige_sinal, String(sheet.exige_sinal));
    ok("e-mail", sheet.dono_email === truth.dono_email, sheet.dono_email);
    return checks;
}

async function simulate(key) {
    const persona = PERSONAS[key];
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "botai-sim-"));
    const db = new Database(path.join(dir, "db.json"));
    await db.init();
    const llm = new LLMService();
    const dave = new DaveEngine({ db, llm, clientsDir: path.join(dir, "clients") });

    out(`\n${"═".repeat(72)}\n🎭 ${key.toUpperCase()} — ${persona.site.empresa}\n${"═".repeat(72)}`);
    const t0 = Date.now();
    const transcript = [];
    let { session, reply } = await dave.start({ channel: "site", site: persona.site });
    transcript.push({ role: "dave", text: reply });
    out(`🤖 Dave: ${reply.replace(/\n+/g, " ⏎ ")}`);

    let sentSheet = false;
    for (let turn = 0; turn < 40 && !["test-drive", "ativo", "revisao"].includes(session.stage); turn++) {
        if (persona.planilha && !sentSheet && /planilha/i.test(reply)) {
            sentSheet = true;
            out(`📎 (dono envia a planilha)`);
            ({ session, reply } = await dave.catalog(session.id, persona.planilha.catalogo, persona.planilha.csv));
            transcript.push({ role: "dave", text: reply });
            out(`🤖 Dave: ${reply.replace(/\n+/g, " ⏎ ").slice(0, 400)}`);
            continue;
        }
        const answer = await ownerReply(llm, persona, transcript);
        transcript.push({ role: "owner", text: answer });
        out(`👤 Dono: ${answer.replace(/\n+/g, " ⏎ ")}`);
        ({ session, reply } = await dave.message(session.id, answer));
        transcript.push({ role: "dave", text: reply });
        out(`🤖 Dave: ${reply.replace(/\n+/g, " ⏎ ").slice(0, 700)}`);
    }

    const s = dave.get(session.id);
    const checks = score(s.sheet, persona.truth);
    const owners = transcript.filter((m) => m.role === "owner").length;
    out(`\n📊 Resultado ${key}: etapa final "${s.stage}" · ${owners} respostas do dono · ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    for (const c of checks) out(`   ${c.pass ? "✅" : "❌"} ${c.name}: ${c.detail}`);
    if (s.qa) {
        out(`   🧪 teste interno: ${s.qa.passed}/${s.qa.total}`);
        for (const r of s.qa.results.filter((x) => !x.ok)) out(`      ❌ ${r.id}: ${r.problems.join("; ")} | "${r.reply}"`);
    }
    return { key, stage: s.stage, owners, passed: checks.filter((c) => c.pass).length, total: checks.length };
}

const keys = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PERSONAS);
const results = [];
for (const k of keys) results.push(await simulate(k));
out(`\n${"═".repeat(72)}\n📋 RESUMO`);
for (const r of results) out(`   ${r.key}: ficha ${r.passed}/${r.total} · ${r.owners} respostas · etapa "${r.stage}"`);
