import Fastify from "fastify";
import cors from "@fastify/cors";
import "dotenv/config";
import { MessageController } from "./controllers/message.js";
import { OnboardingController } from "./controllers/onboarding.js";
import { Database } from "./services/database.js";
import { LLMService } from "./services/llm.js";
import { WhatsAppService } from "./services/whatsapp.js";
import { getClientId, loadClients } from "./config/client-mapper.js";

const fastify = Fastify({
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

// Habilitar CORS
await fastify.register(cors, {
    origin: true,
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
    db = new Database();
    await db.init();

    // Inicializar controllers
    const clientId = process.env.CLIENT_ID || "default";
    messageController = new MessageController(clientId);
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
// ROTAS DE TESTE (HTTP)
// ==========================================

/**
 * POST /api/message
 * Envia mensagem para o bot (para testes locais)
 */
fastify.post("/api/message", async (request, reply) => {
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
fastify.get("/api/conversation/:phone", async (request, reply) => {
    const { phone } = request.params;

    const conversation = db.getConversation(phone);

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
fastify.delete("/api/conversation/:phone", async (request, reply) => {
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
fastify.get("/api/appointments", async (request, reply) => {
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
fastify.post("/api/appointments/:id/cancel", async (request, reply) => {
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
fastify.get("/api/stats", async (request, reply) => {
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
fastify.get("/auth/google", async (request, reply) => {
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
// WEBHOOK DE PAGAMENTO (TRIAL -> CONVERTED)
// ==========================================

/**
 * POST /webhook/payment
 * Recebe sinal do gateway de pagamento (Stripe, Mercado Pago, etc)
 */
fastify.post("/webhook/payment", async (request, reply) => {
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
fastify.get("/health", async (request, reply) => {
    const llm = new LLMService();
    const whatsapp = new WhatsAppService();

    const llmOk = await llm.testConnection();
    const whatsappOk = await whatsapp.testConnection();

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
// INICIAR SERVIDOR
// ==========================================

const start = async () => {
    try {
        const port = process.env.PORT || 3000;
        const host = "0.0.0.0";

        await fastify.listen({ port, host });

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

// Tratamento de shutdown
process.on("SIGINT", async () => {
    console.log("\n\n👋 Encerrando servidor...");
    await fastify.close();
    process.exit(0);
});
