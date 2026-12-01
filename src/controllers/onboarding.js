import { LLMService } from "../services/llm.js";
import { getDatabase } from "../services/database.js";
import { WhatsAppService } from "../services/whatsapp.js";
import { PromptBuilder } from "../config/prompt-builder.js";
import {
    ONBOARDING_RULES,
    ONBOARDING_STATES,
} from "../config/prompt-onboarding.js";
import fs from "fs/promises";
import path from "path";
import { addClient } from "../config/client-mapper.js";

const ONBOARDING_ID = "botai-onboarding";

export class OnboardingController {
    constructor() {
        this.llm = new LLMService();
        this.db = getDatabase();
        this.whatsapp = new WhatsAppService();
        this.initialized = false;
    }

    async init() {
        if (this.initialized) return;

        console.log("🚀 Inicializando OnboardingController");

        await this.db.init();

        const llmOk = await this.llm.testConnection();
        if (!llmOk) {
            throw new Error("LM Studio não está respondendo!");
        }

        this.initialized = true;
        console.log("✅ OnboardingController pronto!\n");
    }

    async processOnboarding(phone, text) {
        try {
            console.log(`\n${"=".repeat(70)}`);
            console.log(`📨 Onboarding: ${phone}`);
            console.log(`💬 "${text}"`);
            console.log("=".repeat(70));

            if (!this.initialized) {
                await this.init();
            }

            // Buscar histórico
            let conversation = this.db.getConversation(ONBOARDING_ID, phone);
            
            // Adicionar mensagem do usuário
            conversation.push({
                role: "user",
                content: text,
            });

            // Construir prompt do Meta-Bot
            const systemPrompt = this.buildOnboardingPrompt();
            const messages = [
                { role: "system", content: systemPrompt },
                ...conversation,
            ];

            // Enviar para IA
            console.log("🤖 Enviando para IA...");
            const response = await this.llm.chat(messages);

            if (response.error) {
                console.error("❌ Erro na IA:", response.errorMessage);
                await this.whatsapp.send(
                    phone,
                    "Desculpe, tive um problema. Pode tentar novamente?"
                );
                return;
            }

            const aiResponse = response.content;
            console.log(`✅ IA respondeu`);

            // Adicionar resposta ao histórico
            conversation.push({
                role: "assistant",
                content: aiResponse,
            });

            // Salvar conversa
            await this.db.saveConversation(ONBOARDING_ID, phone, conversation);

            // Tentar extrair dados estruturados
            await this.tryExtractOnboardingData(phone, conversation);

            // Enviar resposta
            await this.whatsapp.send(phone, aiResponse);

            console.log("✅ Mensagem processada!\n");
        } catch (error) {
            console.error("❌ Erro no onboarding:", error);
            await this.whatsapp.send(
                phone,
                "Desculpe, tive um problema. Pode tentar novamente?"
            );
        }
    }

    buildOnboardingPrompt() {
        return `${ONBOARDING_RULES}

# SUA TAREFA

Você está conduzindo um processo de onboarding para criar um chatbot.
Siga o FLUXO DE PERGUNTAS exatamente como está escrito.

Uma pergunta por vez.
Aguarde a resposta.
Valide.
Próxima pergunta.

Quando o usuário responder a última pergunta, diga:
"✅ PRONTO! Coletei tudo. Vou gerar seu bot agora... ⏳"

E pare de responder. O sistema fará o resto automaticamente.
`;
    }

    async tryExtractOnboardingData(phone, conversation) {
        try {
            // Só tenta extrair após algumas mensagens
            if (conversation.length < 4) return;

            const extractionPrompt = this.buildOnboardingExtractionPrompt();
            
            // Transformar a conversa em um texto plano (transcript)
            const transcript = conversation
                .map((m) => `${m.role === "user" ? "CLIENTE" : "DAVE"}: ${m.content}`)
                .join("\n\n");

            const messages = [
                { role: "system", content: extractionPrompt },
                { 
                    role: "user", 
                    content: `Por favor, analise a conversa abaixo e extraia os dados estritamente no formato JSON solicitado. Não adicione nenhum comentário, responda APENAS com o JSON.\n\nCONVERSA:\n${transcript}` 
                },
            ];

            console.log("🔍 Extraindo dados do onboarding...");
            const extracted = await this.llm.extract(messages);

            if (!extracted) {
                console.log("⚠️  Não conseguiu extrair ainda");
                return;
            }

            console.log(
                "📋 Dados extraídos:",
                JSON.stringify(extracted, null, 2)
            );

            // Verificar se está completo
            if (extracted.status === "completo") {
                console.log("✅ Onboarding completo! Gerando config...");
                await this.generateClientConfig(phone, extracted);
            }
        } catch (error) {
            console.error("❌ Erro ao extrair dados:", error);
        }
    }

    buildOnboardingExtractionPrompt() {
        return `Extraia dados do onboarding em JSON.
Analise a conversa COMPLETA e preencha o que encontrar.

FORMATO:
{
  "owner_name": "string ou null",
  "owner_email": "string ou null",
  "bot_name": "string ou null",
  "bot_phone": "string ou null",
  "business_name": "string ou null",
  "business_type": "string ou null",
  "services": [
    {"name": "string", "price": number}
  ],
  "employees": ["string"],
  "schedule_hours": "string ou null",
  "address": "string ou null",
  "payment_methods": ["string"],
  "requires_advance": boolean,
  "cancellation_rules": "string ou null",
  "bot_personality": "string ou null",
  "faq": [
    {"pergunta": "string", "resposta": "string"}
  ],
  "status": "completo ou incompleto"
}

REGRAS:
- owner_name: Nome do dono
- owner_email: Email do dono
- bot_name: Nome que o usuário escolheu para o chatbot
- bot_phone: Telefone do bot (incluindo código do país e DDD)
- business_name: Nome da empresa
- business_type: Ramo de atividade
- services: Lista de produtos/serviços com preço
- employees: Lista de nomes de funcionários (se houver)
- schedule_hours: Horários de funcionamento
- address: Endereço do local ou se é online/domicílio
- payment_methods: PIX, Cartão, Dinheiro, etc
- requires_advance: true se exige sinal/adiantamento, false caso contrário
- cancellation_rules: Regras de atraso e cancelamento
- bot_personality: Como o bot deve se comportar (formal, descontraído, etc)
- faq: Lista com as perguntas frequentes e suas respostas
- status: "completo" APENAS se tiver TODOS os campos principais preenchidos (exceto employees e faq que podem ser vazios)

Retorne APENAS o JSON.`;
    }

    async generateClientConfig(phone, data) {
        try {
            console.log("🏗️  Gerando configuração do cliente...");

            // Limpar telefone
            const cleanPhone = data.bot_phone ? data.bot_phone.replace(/\D/g, "") : phone.replace(/\D/g, "");
            
            // Gerar ID dinâmico combinando nome da empresa e telefone
            const safeBusinessName = (data.business_name || data.business_type || "cliente")
                .toLowerCase()
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "") // Remove acentos
                .replace(/[^a-z0-9]/g, "-") // Troca espaços e caracteres estranhos por hífen
                .replace(/-+/g, "-") // Remove hifens múltiplos
                .replace(/^-|-$/g, ""); // Remove hífen das bordas
                
            const clientId = `${safeBusinessName}-${cleanPhone}`;
            
            // Criar JSON do cliente
            const clientConfig = {
                id: clientId,
                active: true,
                owner: {
                    name: data.owner_name,
                    email: data.owner_email,
                    phone: phone
                },
                trial: {
                    enabled: true,
                    startDate: new Date().toISOString(),
                    endDate: new Date(
                        Date.now() + 7 * 24 * 60 * 60 * 1000
                    ).toISOString(),
                },
                business: {
                    name: data.business_name || data.business_type,
                    type: data.business_type,
                    category: "Serviços",
                    phone: cleanPhone,
                    address: data.address || "Endereço não informado",
                    description: `Especialista em ${data.business_type}`
                },
                ai: {
                    name: data.bot_name || "Assistente Virtual",
                    personality: data.bot_personality || "profissional e eficiente",
                    greeting: `Olá! Sou o(a) ${data.bot_name || "assistente virtual"}. Como posso ajudar com ${data.business_name || data.business_type}?`,
                    faq: data.faq || []
                },
                schedule: this.parseSchedule(data.schedule_hours),
                services: this.parseServices(data.services),
                professionals: { 
                    enabled: data.employees && data.employees.length > 0,
                    list: data.employees ? data.employees.map(name => ({ name })) : []
                },
                upsell: { enabled: false },
                payments: {
                    methods: data.payment_methods && data.payment_methods.length > 0 ? data.payment_methods : ["Dinheiro", "PIX"],
                    requiresAdvance: data.requires_advance === true,
                },
                features: {
                    reminder24h: true,
                    googleCalendar: true, // Habilitar Google Calendar por padrão
                    cancellationRules: data.cancellation_rules || null
                },
            };

            // Salvar arquivo JSON
            const configPath = path.join(
                process.cwd(),
                "src",
                "config",
                "clients",
                `${clientId}.json`
            );

            await fs.writeFile(
                configPath,
                JSON.stringify(clientConfig, null, 2),
                "utf8"
            );
            console.log(`✅ Config salva: ${configPath}`);

            // 1. Adicionar ao client-mapper em memória
            addClient(cleanPhone, clientId);

            // 2. Salvar no Database (para persistência e tokens)
            await this.db.saveClientConfig(clientId, clientConfig);

            // 3. Iniciar Trial no Database
            await this.db.startTrial(clientId, cleanPhone);

            // Enviar confirmação final
            const authLink = `http://localhost:3000/auth/google?clientId=${clientId}`;
            
            const confirmationMessage = `
🎉 SEU BOT ESTÁ NO AR!

📱 Número: ${cleanPhone}
⏰ Trial: 7 dias grátis

⚠️ IMPORTANTE: Para que o bot possa agendar na sua agenda, você precisa autorizar o acesso ao Google Calendar.
🔗 Clique aqui para conectar: ${authLink}

✅ Depois de conectar, pode testar digitando 'oi' nesse número!

Seus dados:
👤 Nome: ${data.owner_name}
📧 Email: ${data.owner_email}
🤖 Bot: ${data.bot_name || "Não informado"}
🏢 Empresa: ${data.business_name || "Não informado"} (${data.business_type})
👥 Equipe: ${data.employees ? data.employees.join(", ") : "Apenas você"}

Obrigado por usar o BotAI! 🚀
      `.trim();

            await this.whatsapp.send(phone, confirmationMessage);

            // Limpar o histórico do Dave para ele não ficar "preso" no contexto e começar a fingir que é o bot criado!
            await this.db.clearConversation(ONBOARDING_ID, phone);

            console.log("🎉 Onboarding finalizado com sucesso!");
        } catch (error) {
            console.error("❌ Erro ao gerar config:", error);
            await this.whatsapp.send(
                phone,
                "Ops! Tivemos um problema ao gerar seu bot. Vou te ajudar a resolver! 🔧"
            );
        }
    }

    parseSchedule(hoursText) {
        // Default schedule
        return {
            hours: { start: "09:00", end: "18:00" },
            days: [1, 2, 3, 4, 5, 6],
            interval: 60,
        };
    }

    parseServices(services) {
        if (!services) return [];
        return services.map((service, index) => ({
            id: `servico-${index + 1}`,
            name: service.name,
            category: "Geral",
            price: service.price || 0,
            duration: 60,
            emoji: "✨",
        }));
    }
}
