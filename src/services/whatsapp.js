import axios from "axios";
import "dotenv/config";

export class WhatsAppService {
    constructor(useMock = false) {
        this.useMock = useMock || process.env.WHATSAPP_MOCK === "true";

        if (!this.useMock) {
            this.api = axios.create({
                baseURL: process.env.EVOLUTION_API_URL,
                headers: {
                    "Content-Type": "application/json",
                    apikey: process.env.EVOLUTION_API_KEY,
                },
                timeout: 10000,
            });

            this.instance = process.env.EVOLUTION_INSTANCE;
        }

        console.log(
            `📱 WhatsApp Service inicializado (${
                this.useMock ? "MOCK" : "REAL"
            })`
        );
    }

    /**
     * Envia mensagem de texto
     */
    async send(phone, message) {
        if (this.useMock) {
            return this.sendMock(phone, message);
        }

        try {
            // Formatar número (adicionar @s.whatsapp.net se necessário)
            const formattedPhone = this.formatPhone(phone);

            const response = await this.api.post(
                `/message/sendText/${this.instance}`,
                {
                    number: formattedPhone,
                    text: message,
                }
            );

            console.log(`📤 Mensagem enviada para ${phone}`);
            return {
                success: true,
                messageId: response.data?.key?.id,
            };
        } catch (error) {
            console.error("❌ Erro ao enviar WhatsApp:", error.message);

            // Fallback para mock se API falhar
            console.log("⚠️  Usando modo MOCK como fallback");
            return this.sendMock(phone, message);
        }
    }

    /**
     * Envia imagem com legenda
     */
    async sendImage(phone, imageUrl, caption = "") {
        if (this.useMock) {
            console.log(`\n🖼️  MOCK - Imagem para ${phone}:`);
            console.log(`URL: ${imageUrl}`);
            console.log(`Caption: ${caption}\n`);
            return { success: true, mock: true };
        }

        try {
            const formattedPhone = this.formatPhone(phone);

            const response = await this.api.post(
                `/message/sendMedia/${this.instance}`,
                {
                    number: formattedPhone,
                    mediatype: "image",
                    media: imageUrl,
                    caption,
                }
            );

            console.log(`🖼️  Imagem enviada para ${phone}`);
            return {
                success: true,
                messageId: response.data?.key?.id,
            };
        } catch (error) {
            console.error("❌ Erro ao enviar imagem:", error.message);
            return { success: false, error: error.message };
        }
    }

    /**
     * Envia documento/arquivo
     */
    async sendDocument(phone, fileUrl, filename) {
        if (this.useMock) {
            console.log(`\n📄 MOCK - Documento para ${phone}:`);
            console.log(`Arquivo: ${filename}`);
            console.log(`URL: ${fileUrl}\n`);
            return { success: true, mock: true };
        }

        try {
            const formattedPhone = this.formatPhone(phone);

            const response = await this.api.post(
                `/message/sendMedia/${this.instance}`,
                {
                    number: formattedPhone,
                    mediatype: "document",
                    media: fileUrl,
                    fileName: filename,
                }
            );

            console.log(`📄 Documento enviado para ${phone}`);
            return {
                success: true,
                messageId: response.data?.key?.id,
            };
        } catch (error) {
            console.error("❌ Erro ao enviar documento:", error.message);
            return { success: false, error: error.message };
        }
    }

    /**
     * Envia botões (se suportado)
     */
    async sendButtons(phone, message, buttons) {
        if (this.useMock) {
            console.log(`\n🔘 MOCK - Botões para ${phone}:`);
            console.log(`Mensagem: ${message}`);
            console.log("Botões:", buttons.map((b) => b.text).join(", "));
            console.log();
            return { success: true, mock: true };
        }

        try {
            const formattedPhone = this.formatPhone(phone);

            const response = await this.api.post(
                `/message/sendButtons/${this.instance}`,
                {
                    number: formattedPhone,
                    text: message,
                    buttons: buttons.map((btn, i) => ({
                        id: btn.id || `btn_${i}`,
                        text: btn.text,
                    })),
                }
            );

            console.log(`🔘 Botões enviados para ${phone}`);
            return {
                success: true,
                messageId: response.data?.key?.id,
            };
        } catch (error) {
            console.error("❌ Erro ao enviar botões:", error.message);
            // Fallback: envia só o texto
            return this.send(phone, message);
        }
    }

    /**
     * MOCK: Simula envio (para testes locais)
     */
    sendMock(phone, message) {
        console.log("\n" + "=".repeat(60));
        console.log(`📱 MOCK WhatsApp → ${phone}`);
        console.log("─".repeat(60));
        console.log(message);
        console.log("=".repeat(60) + "\n");

        return {
            success: true,
            mock: true,
            phone,
            timestamp: new Date().toISOString(),
        };
    }

    /**
     * Formata número de telefone
     */
    formatPhone(phone) {
        // Remove caracteres não numéricos
        let cleaned = phone.replace(/\D/g, "");

        // Se já tem @s.whatsapp.net, retorna como está
        if (phone.includes("@s.whatsapp.net")) {
            return phone;
        }

        // Adiciona código do país se não tiver (assume Brasil)
        if (!cleaned.startsWith("55")) {
            cleaned = "55" + cleaned;
        }

        // Adiciona sufixo do WhatsApp
        return `${cleaned}@s.whatsapp.net`;
    }

    /**
     * Valida se número é válido
     */
    isValidPhone(phone) {
        const cleaned = phone.replace(/\D/g, "");

        // Número brasileiro: 55 + DDD (2 dígitos) + número (8 ou 9 dígitos)
        // Exemplo: 5511999999999 (13 dígitos no total)
        return cleaned.length >= 12 && cleaned.length <= 13;
    }

    /**
     * Testa conexão com API
     */
    async testConnection() {
        if (this.useMock) {
            console.log("✅ WhatsApp MOCK - Sempre disponível");
            return true;
        }

        try {
            console.log("🔌 Testando conexão com Evolution API...");

            const response = await this.api.get(
                `/instance/connectionState/${this.instance}`
            );

            if (response.data?.state === "open") {
                console.log("✅ WhatsApp conectado e funcionando!");
                return true;
            } else {
                console.warn(
                    "⚠️  WhatsApp conectado mas estado:",
                    response.data?.state
                );
                return false;
            }
        } catch (error) {
            console.error("❌ Erro ao testar WhatsApp:", error.message);
            console.log(
                "💡 Dica: Certifique-se que Evolution API está rodando"
            );
            return false;
        }
    }

    /**
     * Retorna informações da instância
     */
    async getInstanceInfo() {
        if (this.useMock) {
            return {
                mock: true,
                message: "Modo de teste ativo",
            };
        }

        try {
            const response = await this.api.get(
                `/instance/fetchInstances/${this.instance}`
            );
            return response.data;
        } catch (error) {
            console.error(
                "❌ Erro ao buscar info da instância:",
                error.message
            );
            return null;
        }
    }

    /**
     * Marca mensagem como lida
     */
    async markAsRead(phone, messageId) {
        if (this.useMock) {
            console.log(`✓ MOCK - Marcado como lido: ${messageId}`);
            return { success: true };
        }

        try {
            await this.api.post(`/chat/markMessageAsRead/${this.instance}`, {
                remoteJid: this.formatPhone(phone),
                id: messageId,
            });

            return { success: true };
        } catch (error) {
            console.error("❌ Erro ao marcar como lida:", error.message);
            return { success: false };
        }
    }

    /**
     * Envia status de "digitando..."
     */
    async sendTyping(phone, duration = 3000) {
        if (this.useMock) {
            console.log(`⌨️  MOCK - Digitando para ${phone}...`);
            return { success: true };
        }

        try {
            await this.api.post(`/chat/sendPresence/${this.instance}`, {
                number: this.formatPhone(phone),
                presence: "composing",
                delay: duration,
            });

            return { success: true };
        } catch (error) {
            // Não é crítico, então só loga
            console.warn("⚠️  Não conseguiu enviar status de digitando");
            return { success: false };
        }
    }

    /**
     * Alterna entre MOCK e REAL
     */
    setMockMode(enabled) {
        this.useMock = enabled;
        console.log(
            `📱 WhatsApp alterado para modo ${enabled ? "MOCK" : "REAL"}`
        );
    }

    /**
     * Retorna o modo atual
     */
    isMockMode() {
        return this.useMock;
    }
}
