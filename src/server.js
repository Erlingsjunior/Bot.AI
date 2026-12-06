import Fastify from "fastify";
import cors from "@fastify/cors";
import "dotenv/config";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { MessageController } from "./controllers/message.js";
import { OnboardingController } from "./controllers/onboarding.js";
import { getDatabase } from "./services/database.js";
import { LLMService } from "./services/llm.js";
import { WhatsAppService } from "./services/whatsapp.js";
import { getClientId, loadClients } from "./config/client-mapper.js";
import { getProfile } from "./services/branch-profiles.js";
import { buildTemplateCsv } from "./services/catalog.js";
import { PAYMENT_MODE } from "./config/plans.js";
import { exigeAdmin } from "./services/admin-auth.js";
import { telefoneDeAvisos } from "./services/avisos.js";
import { limpaSugestoes, semMarcas } from "./services/decision.js";
import { ARQUIVOS_DE_AVATAR, avatarDoNegocio } from "./config/avatares.js";
import { enviarResumoDoDia, agendarResumoDiario } from "./services/resumo-do-dia.js";
import { agendarCopiaDiaria } from "./services/copia-de-seguranca.js";

const fastify = Fastify({
    // ao ligar, o motor testa a IA; com o LM Studio ainda carregando o modelo
    // (PC acabou de ligar) isso passa dos 10 s padrão e o motor desistia
    pluginTimeout: 90000,
    logger: {
        transport: {
            target: "pino-pretty",
            options: {
                translateTime: "HH:MM:ss",
                ignore: "pid,hostname",
            },
        },
    },
});

// CORS: só os sites da lista falam com o motor pelo navegador.
// A lista vem de CORS_ORIGENS (separada por vírgula); sem ela, valem o site
// da T.I.Sunami e o endereço de desenvolvimento.
const ORIGENS_PERMITIDAS = (
    process.env.CORS_ORIGENS ||
    "https://www.tisunami.com,https://tisunami.com,http://localhost:3000"
)
    .split(",")
    .map((origem) => origem.trim())
    .filter(Boolean);

await fastify.register(cors, {
    origin: ORIGENS_PERMITIDAS,
});

// Instâncias globais
let messageController;
let onboardingController;
let db;

// ==========================================
// INICIALIZAÇÃO
// ==========================================

fastify.addHook("onReady", async () => {
    console.log("\n" + "=".repeat(70));
    console.log("🚀 BOTAI - Sistema de Agendamento Inteligente");
    console.log("=".repeat(70) + "\n");

    // Carregar clientes dinamicamente
    await loadClients();

    // Inicializar banco de dados
    db = getDatabase();
    await db.init();

    // Inicializar controllers

    messageController = new MessageController();
    onboardingController = new OnboardingController();

    try {
        await messageController.init();
        await onboardingController.init();
        console.log("✅ Sistema inicializado com sucesso!\n");
    } catch (error) {
        console.error("❌ Erro na inicialização:", error.message);
        console.error("💡 Certifique-se que o LM Studio está rodando!\n");
        process.exit(1);
    }

    // Mostrar estatísticas
    const stats = db.getStats();
    console.log("📊 Estatísticas:");
    console.log(`   • Conversas ativas: ${stats.totalConversations}`);
    console.log(`   • Agendamentos: ${stats.totalAppointments}`);
    console.log(`   • Clientes: ${stats.totalClients}`);
    console.log(`   • Trials ativos: ${stats.activeTrials}`);
    console.log();
});

// ==========================================
// ROTAS INTERNAS: só com a chave de administrador
// ==========================================
// O motor fica público pelo túnel. Conversas, agenda e estatísticas têm dados
// pessoais (LGPD): sem ADMIN_KEY no .env essas rotas ficam fechadas para todos.
const ADMIN = { preHandler: exigeAdmin };

// ==========================================
// ROTAS DE TESTE (HTTP)
// ==========================================

/**
 * POST /api/message
 * Envia mensagem para o bot (para testes locais)
 */
fastify.post("/api/message", ADMIN, async (request, reply) => {
    try {
        const { phone, message } = request.body;

        if (!phone || !message) {
            return reply.code(400).send({
                error: "phone e message são obrigatórios",
            });
        }

        console.log(`\n📨 API Request: ${phone} → "${message}"`);

        // Roteamento Inteligente
        const clientId = getClientId(phone);

        if (clientId === "botai-onboarding") {
            console.log("🔀 Roteando para OnboardingController");
            await onboardingController.processOnboarding(phone, message);
        } else {
            console.log(`🔀 Roteando para MessageController (Cliente: ${clientId})`);
            await messageController.processMessage(phone, message);
        }

        return {
            success: true,
            message: "Mensagem processada",
        };
    } catch (error) {
        console.error("❌ Erro na rota /api/message:", error);
        return reply.code(500).send({
            error: error.message,
        });
    }
});

/**
 * GET /api/conversation/:phone
 * Busca histórico de conversa
 */
fastify.get("/api/conversation/:phone", ADMIN, async (request, reply) => {
    const { phone } = request.params;

    const conversation = db.getConversation(getClientId(phone), phone);

    return {
        phone,
        messageCount: conversation.length,
        messages: conversation,
    };
});

/**
 * DELETE /api/conversation/:phone
 * Reseta conversa
 */
fastify.delete("/api/conversation/:phone", ADMIN, async (request, reply) => {
    const { phone } = request.params;

    await messageController.resetConversation(phone);

    return {
        success: true,
        message: `Conversa de ${phone} resetada`,
    };
});

/**
 * GET /api/appointments
 * Lista agendamentos
 */
fastify.get("/api/appointments", ADMIN, async (request, reply) => {
    const { date, phone, clientId } = request.query;

    const filter = {};
    if (date) filter.date = date;
    if (phone) filter.phone = phone;
    if (clientId) filter.clientId = clientId;

    const appointments = db.getAppointments(filter);

    return {
        total: appointments.length,
        appointments,
    };
});

/**
 * POST /api/appointments/:id/cancel
 * Cancela agendamento
 */
fastify.post("/api/appointments/:id/cancel", ADMIN, async (request, reply) => {
    const { id } = request.params;

    const success = await db.cancelAppointment(id);

    if (success) {
        return { success: true, message: "Agendamento cancelado" };
    } else {
        return reply.code(404).send({ error: "Agendamento não encontrado" });
    }
});

/**
 * GET /api/stats
 * Estatísticas gerais
 */
fastify.get("/api/stats", ADMIN, async (request, reply) => {
    return db.getStats();
});

// ==========================================
// ROTAS DE AUTENTICAÇÃO (OAuth2)
// ==========================================

/**
 * GET /auth/google
 * Inicia o fluxo de autenticação
 * Query: ?clientId=11999998888
 */
fastify.get("/auth/google", ADMIN, async (request, reply) => {
    const { clientId } = request.query;

    if (!clientId) {
        return reply.code(400).send({ error: "clientId é obrigatório" });
    }

    const url = db.calendar.generateAuthUrl(clientId);
    return reply.redirect(url);
});

/**
 * GET /auth/google/callback
 * Callback do Google com o código
 */
fastify.get("/auth/google/callback", async (request, reply) => {
    const { code, state } = request.query;

    if (!code) {
        return reply.code(400).send({ error: "Código não fornecido" });
    }

    try {
        // O 'state' contém o clientId que passamos na ida
        const clientId = state;
        
        console.log(`🔑 Recebendo tokens para cliente: ${clientId}`);

        // Trocar código por tokens
        const tokens = await db.calendar.getTokens(code);

        if (tokens.refresh_token) {
            // Salvar refresh token na config do cliente
            const clientConfig = db.getClientConfig(clientId);
            
            if (clientConfig) {
                clientConfig.googleRefreshToken = tokens.refresh_token;
                clientConfig.features = clientConfig.features || {};
                clientConfig.features.googleCalendar = true; // Ativa a feature
                
                await db.saveClientConfig(clientId, clientConfig);
                
                return reply.type('text/html').send(`
                    <h1>✅ Conectado com Sucesso!</h1>
                    <p>O Google Calendar foi vinculado ao seu bot.</p>
                    <p>Você pode fechar esta janela.</p>
                `);
            } else {
                return reply.code(404).send({ error: "Cliente não encontrado" });
            }
        } else {
            return reply.code(400).send({ 
                error: "Não foi possível obter o Refresh Token. Tente revogar o acesso e conectar novamente." 
            });
        }
    } catch (error) {
        console.error("❌ Erro no callback OAuth2:", error);
        return reply.code(500).send({ error: error.message });
    }
});

// ==========================================
// WEBHOOK WHATSAPP
// ==========================================

/**
 * POST /webhook/whatsapp
 * Recebe mensagens do Evolution API
 */
fastify.post("/webhook/whatsapp", async (request, reply) => {
    try {
        const payload = request.body;

        // Log do webhook
        console.log("📨 Webhook recebido:", JSON.stringify(payload, null, 2));

        // Extrair dados da mensagem
        const { key, message } = payload;

        if (!key || !message) {
            console.warn("⚠️  Webhook sem key ou message");
            return { success: false };
        }

        // Extrair telefone
        const phone = key.remoteJid?.replace("@s.whatsapp.net", "");

        if (!phone) {
            console.warn("⚠️  Webhook sem telefone válido");
            return { success: false };
        }

        // Extrair texto da mensagem
        const text =
            message.conversation ||
            message.extendedTextMessage?.text ||
            message.imageMessage?.caption ||
            "";

        if (!text) {
            console.log("ℹ️  Mensagem sem texto (mídia, audio, etc)");
            return { success: true, message: "Ignorando mensagem sem texto" };
        }

        // Ignorar mensagens enviadas pelo próprio bot
        if (key.fromMe) {
            console.log("ℹ️  Ignorando mensagem enviada pelo bot");
            return { success: true };
        }

        console.log(`📱 WhatsApp de ${phone}: "${text}"`);

        // Roteamento Inteligente
        const clientId = getClientId(phone);

        if (clientId === "botai-onboarding") {
            console.log("🔀 Roteando para OnboardingController");
            await onboardingController.processOnboarding(phone, text);
        } else {
            console.log(`🔀 Roteando para MessageController (Cliente: ${clientId})`);
            await messageController.processMessage(phone, text);
        }

        return { success: true };
    } catch (error) {
        console.error("❌ Erro no webhook:", error);
        return reply.code(500).send({ error: error.message });
    }
});

// ==========================================
// CHAT WEB (widget de atendimento em sites)
// ==========================================

/**
 * POST /api/web-chat  { clientId, sessionId, text }
 * Mesmo atendimento do WhatsApp (validador, anti-abuso, cards), com a
 * resposta voltando aqui. Só para negócios com `web.enabled` na config.
 */
// Diário do chat web (data/ fica fora do Git): o "npm run monitor" mostra ao vivo.
const DIARIO_CHAT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "chat-ao-vivo.jsonl");
function registraConversa(item) {
    fs.promises
        .appendFile(DIARIO_CHAT, JSON.stringify({ quando: new Date().toISOString(), ...item }) + "\n")
        .catch((e) => console.warn("⚠️  diário do chat:", e.message));
}

fastify.post("/api/web-chat", async (request, reply) => {
    const { clientId, sessionId, text, formato } = request.body || {};
    // "rico" = a janela sabe desenhar opções dentro da frase ([[...]]); quem não pede recebe texto limpo
    const rico = formato === "rico";
    if (!clientId || !text || !/^[a-zA-Z0-9-]{8,64}$/.test(String(sessionId || ""))) {
        return reply.code(400).send({ error: "clientId, sessionId e text são obrigatórios" });
    }
    const builder = await messageController.ensureClientLoaded(clientId);
    const config = builder.getConfig();
    if (config.id !== clientId || !config.web?.enabled) {
        return reply.code(404).send({ error: "chat web não habilitado para este negócio" });
    }

    const replies = [];
    const actions = [];
    let sugestoes = [];
    let reacao = null;
    let expressao = null;
    let expressoes = null;
    const inicio = Date.now();
    await messageController.processMessage(`web-${sessionId}`, String(text).slice(0, 1000), clientId, {
        saudacaoNaTela: true,
        send: async (_phone, message, meta) => {
            replies.push(rico ? message : semMarcas(message));
            // ex.: { type: "link", href: "/botai#criar", label: "Falar com o Dave" } → o site mostra um botão
            if (meta?.action) actions.push(meta.action);
            // respostas prontas para tocar (as da última fala) e a reação à fala do cliente
            if (meta?.sugestoes) sugestoes = meta.sugestoes;
            if (meta?.reacao) reacao = meta.reacao;
            // qual animação do rosto acompanha a fala (a IA escolhe)
            if (meta?.expressao) expressao = meta.expressao;
            expressoes = meta?.expressoes?.length > 1 ? meta.expressoes : null;
            return { success: true };
        },
    });
    registraConversa({ bot: clientId, sessao: sessionId.slice(-6), pergunta: String(text).slice(0, 1000), respostas: replies.map(semMarcas), ms: Date.now() - inicio });
    return {
        replies,
        actions,
        sugestoes,
        reacao,
        expressao,
        ...(expressoes ? { expressoes } : {}),
        // vazio = uma pessoa da equipe assumiu a conversa
        humanTakeover: replies.length === 0,
    };
});

// ==========================================
// ONBOARDING PELO SITE (Dave)
// ==========================================

const dave = () => onboardingController.dave;
const onboardingError = (reply, error) =>
    reply.code(/não encontrada|não existe|ainda não/.test(error.message) ? 404 : 500).send({ error: error.message });

/** Modelo de planilha do ramo, para download */
fastify.get("/api/modelos/:perfil/:catalogo", async (request, reply) => {
    const { perfil, catalogo } = request.params;
    const key = catalogo.replace(/\.csv$/, "");
    const catalog = getProfile(perfil).catalogos?.[key];
    if (!catalog) return reply.code(404).send({ error: "Modelo não encontrado" });
    return reply
        .type("text/csv; charset=utf-8")
        .header("Content-Disposition", `attachment; filename="botai-${perfil}-${key}.csv"`)
        .send(buildTemplateCsv(catalog));
});

/** Início: dados do formulário do site → primeira mensagem do Dave */
fastify.post("/api/onboarding/start", async (request, reply) => {
    const { empresa, dificuldades, whatsapp, dono_nome, dono_email } = request.body || {};
    if (!empresa || !whatsapp) {
        return reply.code(400).send({ error: "empresa e whatsapp são obrigatórios" });
    }
    return dave().start({ channel: "site", site: { empresa, dificuldades, whatsapp, dono_nome, dono_email } });
});

fastify.get("/api/onboarding/:id", async (request, reply) => {
    try {
        const s = dave().get(request.params.id);
        return { session: dave().view(s), history: s.history };
    } catch (error) {
        return onboardingError(reply, error);
    }
});

fastify.post("/api/onboarding/:id/message", async (request, reply) => {
    const { text } = request.body || {};
    if (!text) return reply.code(400).send({ error: "text é obrigatório" });
    try {
        return await dave().message(request.params.id, String(text).slice(0, 4000));
    } catch (error) {
        return onboardingError(reply, error);
    }
});

/** Planilha preenchida (conteúdo CSV no corpo) */
fastify.post("/api/onboarding/:id/catalog", async (request, reply) => {
    const { catalogo, csv } = request.body || {};
    if (!catalogo || !csv) return reply.code(400).send({ error: "catalogo e csv são obrigatórios" });
    try {
        return await dave().catalog(request.params.id, catalogo, String(csv));
    } catch (error) {
        return onboardingError(reply, error);
    }
});

/** Test-drive: o dono conversa com o bot dele como se fosse cliente */
fastify.post("/api/onboarding/:id/testdrive", async (request, reply) => {
    const { text, formato } = request.body || {};
    if (!text) return reply.code(400).send({ error: "text é obrigatório" });
    try {
        // "rico" = a tela sabe desenhar opções dentro da frase ([[...]]), igual à janela da Marina
        return await dave().testdrive(request.params.id, String(text).slice(0, 1000), { rico: formato === "rico" });
    } catch (error) {
        return onboardingError(reply, error);
    }
});

/**
 * Pagamento. Fase de testes (PAYMENT_MODE=simulado): confirma na hora, nada é cobrado.
 */
fastify.post("/api/onboarding/:id/pay", async (request, reply) => {
    try {
        const s = dave().get(request.params.id);
        if (s.stage !== "ativo" || !s.clientId) return reply.code(409).send({ error: "O bot ainda não foi ativado" });

        if (PAYMENT_MODE === "simulado") {
            await db.convertTrial(s.clientId);
            s.payment = { ...s.payment, status: "pago", paidAt: new Date().toISOString(), simulated: true };
            await db.save();
            return { status: "pago", simulated: true, message: "MODO TESTE: pagamento simulado, nenhum valor foi cobrado." };
        }
        if (PAYMENT_MODE === "pix-manual") {
            s.payment = { ...s.payment, status: "aguardando-confirmacao" };
            await db.save();
            return {
                status: "aguardando-confirmacao",
                pixKey: process.env.PIX_KEY || null,
                amount: s.payment.firstPayment,
                message: "Pague o PIX e aguarde a confirmação.",
            };
        }
        return reply.code(501).send({ error: `Modo de pagamento "${PAYMENT_MODE}" ainda não implementado` });
    } catch (error) {
        return onboardingError(reply, error);
    }
});

/** Painel do Erling (pix-manual): confirma um PIX recebido. Exige ADMIN_KEY. */
fastify.post("/api/admin/payments/:clientId/confirm", ADMIN, async (request, reply) => {
    const ok = await db.convertTrial(request.params.clientId);
    return ok ? { status: "pago" } : reply.code(404).send({ error: "Trial não encontrado" });
});

// ==========================================
// WEBHOOK DE PAGAMENTO (TRIAL -> CONVERTED)
// ==========================================

/**
 * POST /webhook/payment
 * Recebe sinal do gateway de pagamento (Stripe, Mercado Pago, etc)
 */
fastify.post("/webhook/payment", async (request, reply) => {
    // Sem gateway (fase de testes) este webhook fica DESLIGADO: antes, qualquer
    // POST liberava um cliente. Com gateway, exigir assinatura (Etapa 5).
    if (PAYMENT_MODE !== "gateway") {
        return reply.code(404).send({ error: "webhook de pagamento desativado" });
    }
    try {
        const payload = request.body || {};
        console.log("💰 Webhook de pagamento recebido!", JSON.stringify(payload));

        // Extração genérica baseada em padrões comuns (Stripe/MercadoPago)
        const clientId = payload.clientId || payload.data?.metadata?.client_id || payload.metadata?.client_id;
        const status = payload.status || payload.data?.status || payload.type;

        // Se o status for de sucesso ou aprovado
        if (status === "approved" || status === "paid" || status === "payment_intent.succeeded") {
            if (clientId) {
                const converted = await db.convertTrial(clientId);
                if (converted) {
                    console.log(`✅ Pagamento aprovado! Cliente ${clientId} liberado com sucesso.`);
                    return { success: true, message: "Trial convertido com sucesso" };
                } else {
                    return reply.code(404).send({ error: "Trial não encontrado para este cliente" });
                }
            } else {
                return reply.code(400).send({ error: "clientId não fornecido no payload do pagamento" });
            }
        }

        return { success: true, message: "Ignorado (não é evento de aprovação)" };
    } catch (error) {
        console.error("❌ Erro no webhook de pagamento:", error);
        return reply.code(500).send({ error: error.message });
    }
});

// ==========================================
// ROTAS UTILITÁRIAS
// ==========================================

/**
 * GET /health
 * Health check
 */
// Público e SEM chamar a IA: qualquer um na internet pode abrir este endereço,
// então ele não pode gastar crédito. O vigia (scripts/vigia.js) usa esta rota.
fastify.get("/health", async () => ({
    status: db?.initialized ? "ok" : "iniciando",
    timestamp: new Date().toISOString(),
    no_ar_ha_segundos: Math.round(process.uptime()),
    database: db?.initialized ? "online" : "offline",
}));

// Checagem completa (manda UMA pergunta curta para a IA e testa o WhatsApp):
// só com a chave de admin, porque pode gastar crédito da API.
fastify.get("/api/admin/health-completo", ADMIN, async () => {
    const llmOk = await new LLMService().testConnection();
    const whatsappOk = await new WhatsAppService().testConnection();
    return {
        status: "ok",
        timestamp: new Date().toISOString(),
        services: {
            llm: llmOk ? "online" : "offline",
            whatsapp: whatsappOk ? "online" : "mock",
            database: db.initialized ? "online" : "offline",
        },
        stats: db.getStats(),
    };
});

/**
 * GET /
 * Página inicial
 */
// ==========================================
// CHAT EMBUTÍVEL (iframe + widget de uma linha)
// ==========================================

const WEB_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "web");
const webFile = (nome) => fs.readFileSync(path.join(WEB_DIR, nome), "utf8");
const escHtml = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// JSON seguro dentro de <script>
const jsonScript = (v) => JSON.stringify(v).replace(/</g, "\u003c");

const TEMAS = ["claro", "vidro"];

/** Texto legível em cima da cor do cliente: escuro em cor clara (ex.: ciano), branco em cor escura */
function corDoTextoSobre(hex) {
    let h = String(hex).replace("#", "");
    if (h.length === 3) h = [...h].map((c) => c + c).join("");
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const luz = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return luz > 0.4 ? "#020812" : "#ffffff";
}

/** Página de chat de um bot: é o que abre dentro do iframe no site do cliente */
fastify.get("/chat/:clientId", async (request, reply) => {
    const { clientId } = request.params;
    if (!/^[a-zA-Z0-9-]{2,64}$/.test(clientId)) return reply.code(404).send("Bot não encontrado");
    const builder = await messageController.ensureClientLoaded(clientId);
    const config = builder.getConfig();
    if (config.id !== clientId || !config.web?.enabled) return reply.code(404).send("Chat web não habilitado para este bot");
    const cor = /^#[0-9a-f]{3,8}$/i.test(request.query.cor || "") ? request.query.cor : config.web?.cor || "#0A7C8C";
    // tema: o site pode pedir (?tema=vidro, vindo do data-tema do widget); senão, o do JSON do negócio
    const tema = TEMAS.includes(request.query.tema) ? request.query.tema : TEMAS.includes(config.web?.tema) ? config.web.tema : "claro";
    const nome = config.ai?.name || "Assistente";
    const empresa = config.business?.name || "";
    const html = webFile("chat.html")
        .replaceAll("{{TEMA}}", tema)
        .replaceAll("{{SOBRE_COR}}", corDoTextoSobre(cor))
        .replaceAll("{{TITULO}}", escHtml(empresa ? `${nome} · ${empresa}` : nome))
        .replaceAll("{{BOT_NOME}}", escHtml(nome))
        .replaceAll("{{EMPRESA}}", escHtml(config.business?.name || ""))
        .replaceAll("{{INICIAL}}", escHtml(nome.charAt(0).toUpperCase()))
        .replaceAll("{{COR}}", cor)
        .replaceAll("{{BOT_ID_JSON}}", jsonScript(clientId))
        .replaceAll("{{SAUDACAO_JSON}}", jsonScript(config.ai?.greeting || `Oi! Sou ${nome}. Como posso ajudar?`))
        // respostas prontas da saudação (web.sugestoes no JSON do negócio)
        .replaceAll("{{SUGESTOES_JSON}}", jsonScript(limpaSugestoes(config.web?.sugestoes || [])))
        // rosto animado do agente (web.avatar no JSON do negócio); null = só a inicial
        .replaceAll("{{AVATAR_JSON}}", jsonScript(avatarDoNegocio(config)));
    return reply.type("text/html; charset=utf-8").header("Cache-Control", "no-store").send(html);
});

/** Fotos e vídeos dos rostos (só os arquivos da lista; mudam raramente) */
fastify.get("/avatares/:arquivo", async (request, reply) => {
    const { arquivo } = request.params;
    if (!ARQUIVOS_DE_AVATAR.has(arquivo)) return reply.code(404).send();
    const caminho = path.join(WEB_DIR, "avatares", arquivo);
    const tamanho = fs.statSync(caminho).size;
    reply.type(arquivo.endsWith(".jpg") ? "image/jpeg" : "video/mp4").header("Cache-Control", "public, max-age=604800").header("Accept-Ranges", "bytes");
    // o Safari só toca vídeo se o servidor aceitar pedaços (Range)
    const pedaco = /bytes=(\d*)-(\d*)/.exec(request.headers.range || "");
    if (!pedaco) return reply.header("Content-Length", tamanho).send(fs.createReadStream(caminho));
    const ini = pedaco[1] ? Number(pedaco[1]) : 0;
    const fim = Math.min(pedaco[2] ? Number(pedaco[2]) : tamanho - 1, tamanho - 1);
    if (ini > fim) return reply.code(416).header("Content-Range", `bytes */${tamanho}`).send();
    return reply
        .code(206)
        .header("Content-Range", `bytes ${ini}-${fim}/${tamanho}`)
        .header("Content-Length", fim - ini + 1)
        .send(fs.createReadStream(caminho, { start: ini, end: fim }));
});

/** Rostinho do balão fechado: o widget pede pelo bot (404 = sem rosto, fica o ícone) */
fastify.get("/avatar/:clientId", async (request, reply) => {
    const { clientId } = request.params;
    if (!/^[a-zA-Z0-9-]{2,64}$/.test(clientId)) return reply.code(404).send();
    const config = (await messageController.ensureClientLoaded(clientId)).getConfig();
    const avatar = config.id === clientId && config.web?.enabled ? avatarDoNegocio(config) : null;
    if (!avatar) return reply.code(404).send();
    // o widget roda no site de qualquer cliente: estes caminhos são públicos
    return reply.header("Access-Control-Allow-Origin", "*").header("Cache-Control", "no-cache").send({ foto: avatar.foto, oi: avatar.videos.oi.at(-1) }); // o aceno mais curto, para o balão
});

/** Script de uma linha que o cliente cola no site */
fastify.get("/widget.js", async (request, reply) =>
    reply.type("application/javascript; charset=utf-8").header("Cache-Control", "no-cache").send(webFile("widget.js"))
);

/** Página de teste: simula o site de um cliente usando o widget (desligue com WIDGET_DEMO=off). ?tema=vidro mostra o tema vidro num site escuro */
fastify.get("/demo", async (request, reply) => {
    if (process.env.WIDGET_DEMO === "off") return reply.code(404).send();
    const bot = /^[a-zA-Z0-9-]{2,64}$/.test(request.query.bot || "") ? request.query.bot : "tisunami";
    const origem = `${request.protocol}://${request.headers.host}`;
    return reply
        .type("text/html; charset=utf-8")
        .send(
            webFile(request.query.tema === "vidro" ? "demo-vidro.html" : "demo.html")
                .replaceAll("{{BOT}}", bot)
                .replaceAll("{{ORIGEM}}", escHtml(origem))
                .replaceAll("{{COR}}", /^#[0-9a-f]{3,8}$/i.test(request.query.cor || "") ? request.query.cor : "#2ff0de")
        );
});

fastify.get("/", async (request, reply) => {
    return {
        name: "BotAi - Sistema de Agendamento",
        version: "1.0.0",
        status: "online",
        endpoints: {
            test: "POST /api/message",
            conversation: "GET /api/conversation/:phone",
            appointments: "GET /api/appointments",
            stats: "GET /api/stats",
            health: "GET /health",
            webhook: "POST /webhook/whatsapp",
        },
        docs: {
            testMessage: {
                method: "POST",
                url: "/api/message",
                body: {
                    phone: "11999999999",
                    message: "Oi, quero marcar um corte",
                },
            },
        },
    };
});

// ==========================================
// TRATAMENTO DE ERROS
// ==========================================

fastify.setErrorHandler((error, request, reply) => {
    console.error("❌ Erro não tratado:", error);

    reply.code(500).send({
        error: "Erro interno do servidor",
        message: error.message,
    });
});

// ==========================================
// RESUMO DO DIA para o dono (WhatsApp de avisos + monitor)
// ==========================================

// negócios que recebem resumo: os que têm telefone de avisos (no .env ou no JSON)
async function enviarResumos(dia) {
    const llm = new LLMService();
    for (const clientId of RESUMO_NEGOCIOS) {
        const builder = await messageController.ensureClientLoaded(clientId);
        const config = builder.getConfig();
        await enviarResumoDoDia({
            db,
            llm,
            whatsapp: messageController.whatsapp,
            clientId,
            nomeNegocio: config.business?.name || clientId,
            telefone: telefoneDeAvisos(clientId, config),
            dia,
        });
    }
}
const RESUMO_NEGOCIOS = (process.env.RESUMO_NEGOCIOS || "tisunami").split(",").map((s) => s.trim()).filter(Boolean);

/** POST /api/admin/resumo-do-dia  { dia?: "AAAA-MM-DD" } → gera e envia agora */
fastify.post("/api/admin/resumo-do-dia", ADMIN, async (request) => {
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(request.body?.dia || "") ? request.body.dia : undefined;
    await enviarResumos(dia);
    return { ok: true };
});

// ==========================================
// INICIAR SERVIDOR
// ==========================================

const start = async () => {
    try {
        const port = process.env.PORT || 3001;
        const host = "0.0.0.0";

        await fastify.listen({ port, host });
        agendarResumoDiario((dia) => enviarResumos(dia));
        // cópia de segurança do banco: uma por dia em data/copias, guarda as últimas 14
        if (db) agendarCopiaDiaria({ arquivo: db.filePath, pasta: path.join(path.dirname(db.filePath), "copias"), manter: 14 });
        console.log(`📊 Resumo do dia programado para as ${process.env.RESUMO_HORA ?? 20}h (${RESUMO_NEGOCIOS.join(", ")})`);

        console.log("=".repeat(70));
        console.log(`🌐 Servidor rodando em http://localhost:${port}`);
        console.log("=".repeat(70));
        console.log("\n📝 Endpoints disponíveis:");
        console.log(`   • GET  http://localhost:${port}/`);
        console.log(`   • GET  http://localhost:${port}/health`);
        console.log(`   • POST http://localhost:${port}/api/message`);
        console.log(`   • GET  http://localhost:${port}/api/stats`);
        console.log("\n💡 Para testar, use o script: npm run test:chat\n");
    } catch (err) {
        console.error("❌ Erro ao iniciar servidor:", err);
        process.exit(1);
    }
};

start();

// Tratamento de shutdown (Ctrl+C ou o vigia pedindo): termina de gravar o banco antes de sair
async function encerrar() {
    console.log("\n\n👋 Encerrando servidor...");
    await fastify.close();
    await db?.saveQueue;
    process.exit(0);
}
process.on("SIGINT", encerrar);
process.on("SIGTERM", encerrar);

// Ligado pelo vigia: se o vigia for fechado à força (no Windows o filho não morre
// junto), o motor sai sozinho para não ficar segurando a porta 3001.
const PID_DO_VIGIA = Number(process.env.BOTAI_VIGIA_PID) || 0;
if (PID_DO_VIGIA) {
    setInterval(() => {
        try {
            process.kill(PID_DO_VIGIA, 0);
        } catch {
            console.log("🛡️  Vigia fechado: encerrando o motor.");
            encerrar();
        }
    }, 5000).unref();
}
