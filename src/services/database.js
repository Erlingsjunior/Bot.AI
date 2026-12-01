import fs from "fs/promises";
import path from "path";
import { GoogleCalendarService } from "./google-calendar.js";

const DB_FILE = "./data/db.json";

export class Database {
    constructor() {
        this.data = {
            conversations: {}, // { "telefone": [mensagens] }
            appointments: [], // Array de agendamentos
            clients: {}, // { "clientId": config }
            trials: [], // Trials ativos
        };
        this.initialized = false;
        this.calendar = new GoogleCalendarService();
    }

    /**
     * Inicializa o banco de dados
     */
    async init() {
        try {
            const content = await fs.readFile(DB_FILE, "utf8");
            this.data = JSON.parse(content);
            this.initialized = true;
            console.log("✅ Banco de dados carregado");
            console.log(
                `📊 ${Object.keys(this.data.conversations).length} conversas`
            );
            console.log(`📅 ${this.data.appointments.length} agendamentos`);

            // Inicializar Calendar
            await this.calendar.init();
        } catch (error) {
            console.log("📝 Criando novo banco de dados...");
            await this.save();
            this.initialized = true;
        }
    }

    /**
     * Salva no disco
     */
    async save() {
        try {
            await fs.mkdir("./data", { recursive: true });
            await fs.writeFile(DB_FILE, JSON.stringify(this.data, null, 2));
            console.log("💾 Dados salvos");
        } catch (error) {
            console.error("❌ Erro ao salvar:", error.message);
        }
    }

    // ==========================================
    // CONVERSAS
    // ==========================================

    /**
     * Busca histórico de conversa
     */
    getConversation(phone) {
        return this.data.conversations[phone] || [];
    }

    /**
     * Salva conversa
     */
    async saveConversation(phone, messages) {
        this.data.conversations[phone] = messages;
        await this.save();
    }

    /**
     * Limpa conversa (para recomeçar)
     */
    async clearConversation(phone) {
        delete this.data.conversations[phone];
        await this.save();
        console.log(`🗑️  Conversa de ${phone} limpa`);
    }

    /**
     * Lista todas as conversas ativas
     */
    getAllConversations() {
        return Object.keys(this.data.conversations).map((phone) => ({
            phone,
            messageCount: this.data.conversations[phone].length,
            lastMessage: this.data.conversations[phone].slice(-1)[0],
        }));
    }

    // ==========================================
    // AGENDAMENTOS
    // ==========================================

    /**
     * Salva um novo agendamento
     */
    async saveAppointment(appointment) {
        const id = Date.now().toString();

        const newAppointment = {
            id,
            ...appointment,
            createdAt: new Date().toISOString(),
            status: "confirmado",
        };

        this.data.appointments.push(newAppointment);
        await this.save();

        console.log("✅ Agendamento salvo no DB:", id);

        // Tentar salvar no Google Calendar
        const clientConfig = this.getClientConfig(appointment.clientId);
        if (clientConfig && clientConfig.features?.googleCalendar) {
            console.log("📅 Sincronizando com Google Calendar...");
            
            // Calcular horário de fim
            const duration = 60; // Default 60 min se não tiver info
            const startDateTime = `${appointment.data}T${appointment.hora}:00`;
            const endDateTime = new Date(new Date(startDateTime).getTime() + duration * 60000).toISOString();

            const eventData = {
                summary: `${appointment.nome} - ${appointment.servicos.join(", ")}`,
                description: `Cliente: ${appointment.nome}\nTelefone: ${appointment.telefone}\nServiços: ${appointment.servicos.join(", ")}\nProfissional: ${appointment.profissional || "Não especificado"}`,
                start: startDateTime,
                end: endDateTime
            };

            // Usar ID do calendário do cliente se tiver, senão usa primary
            const calendarId = clientConfig.googleCalendarId || "primary";
            const authTokens = clientConfig.googleRefreshToken ? { refresh_token: clientConfig.googleRefreshToken } : null;
            
            await this.calendar.createEvent(calendarId, eventData, authTokens);
        }

        return id;
    }

    /**
     * Busca agendamentos com filtros
     */
    getAppointments(filter = {}) {
        let appointments = [...this.data.appointments];

        if (filter.date) {
            appointments = appointments.filter((a) => a.data === filter.date);
        }

        if (filter.phone) {
            appointments = appointments.filter(
                (a) => a.telefone === filter.phone
            );
        }

        if (filter.clientId) {
            appointments = appointments.filter(
                (a) => a.clientId === filter.clientId
            );
        }

        if (filter.status) {
            appointments = appointments.filter(
                (a) => a.status === filter.status
            );
        }

        return appointments;
    }

    /**
     * Atualiza status de um agendamento
     */
    async updateAppointmentStatus(appointmentId, newStatus) {
        const appointment = this.data.appointments.find(
            (a) => a.id === appointmentId
        );

        if (appointment) {
            appointment.status = newStatus;
            appointment.updatedAt = new Date().toISOString();
            await this.save();
            console.log(`📅 Agendamento ${appointmentId} → ${newStatus}`);
            return true;
        }

        return false;
    }

    /**
     * Cancela um agendamento
     */
    async cancelAppointment(appointmentId) {
        return await this.updateAppointmentStatus(appointmentId, "cancelado");
    }

    // ==========================================
    // DISPONIBILIDADE
    // ==========================================

    /**
     * Verifica se horário está disponível
     */
    async checkAvailability(date, time, clientId = "default") {
        // 1. Checar DB local
        const existing = this.data.appointments.find(
            (a) =>
                a.data === date &&
                a.hora === time &&
                a.status === "confirmado" &&
                a.clientId === clientId
        );

        if (existing) {
            console.log(`⏰ Horário ${date} ${time} ocupado no DB local`);
            return false;
        }

        // 2. Checar Google Calendar (se habilitado)
        const clientConfig = this.getClientConfig(clientId);
        if (clientConfig && clientConfig.features?.googleCalendar) {
            const calendarId = clientConfig.googleCalendarId || "primary";
            const authTokens = clientConfig.googleRefreshToken ? { refresh_token: clientConfig.googleRefreshToken } : null;
            
            const isFree = await this.calendar.checkAvailability(calendarId, date, time, 60, authTokens);
            
            if (!isFree) {
                console.log(`⏰ Horário ${date} ${time} ocupado no Google Calendar`);
                return false;
            }
        }

        return true;
    }

    /**
     * Gera horários alternativos disponíveis
     */
    async getSuggestedTimes(date, requestedTime, clientId = "default") {
        const [hour, minute] = requestedTime.split(":").map(Number);
        const suggestions = [];

        // Tenta horários próximos (±1h, ±2h, ±3h)
        const timeOffsets = [
            { h: 1, m: 0 },
            { h: 2, m: 0 },
            { h: -1, m: 0 },
            { h: 0, m: 30 },
            { h: 0, m: -30 },
            { h: 3, m: 0 },
        ];

        for (const offset of timeOffsets) {
            const newHour = hour + offset.h;
            const newMinute = minute + offset.m;

            // Validar horário comercial (9h-19h)
            if (
                newHour >= 9 &&
                newHour < 19 &&
                newMinute >= 0 &&
                newMinute < 60
            ) {
                const timeStr = `${String(newHour).padStart(2, "0")}:${String(
                    newMinute
                ).padStart(2, "0")}`;

                if (await this.checkAvailability(date, timeStr, clientId)) {
                    suggestions.push({
                        time: timeStr,
                        date: date,
                    });
                }
            }

            if (suggestions.length === 3) break;
        }

        console.log(
            `💡 ${suggestions.length} sugestões para ${date} ${requestedTime}`
        );
        return suggestions;
    }

    // ==========================================
    // CLIENTES (Multi-tenant)
    // ==========================================

    /**
     * Salva configuração de um cliente
     */
    async saveClientConfig(clientId, config) {
        this.data.clients[clientId] = {
            ...config,
            createdAt: config.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        };
        await this.save();
        console.log(`✅ Config do cliente ${clientId} salva`);
    }

    /**
     * Busca config de um cliente
     */
    getClientConfig(clientId) {
        return this.data.clients[clientId] || null;
    }

    /**
     * Lista todos os clientes
     */
    getAllClients() {
        return Object.keys(this.data.clients).map((id) => ({
            id,
            name: this.data.clients[id].business?.name || id,
            active: this.data.clients[id].active !== false,
            createdAt: this.data.clients[id].createdAt,
        }));
    }

    // ==========================================
    // TRIALS
    // ==========================================

    /**
     * Inicia um trial de 7 dias
     */
    async startTrial(clientId, phone) {
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 7);

        const trial = {
            id: Date.now().toString(),
            clientId,
            phone,
            startedAt: new Date().toISOString(),
            expiresAt: expiresAt.toISOString(),
            status: "active",
        };

        this.data.trials.push(trial);
        await this.save();

        console.log(`🎁 Trial iniciado para ${clientId} (${phone})`);
        console.log(`⏰ Expira em: ${expiresAt.toLocaleString("pt-BR")}`);

        return trial;
    }

    /**
     * Verifica se um trial está ativo (ou se já é cliente pagante)
     */
    isTrialActive(clientId) {
        // Busca trial ativo OU convertido
        const trial = this.data.trials.find(
            (t) => t.clientId === clientId && (t.status === "active" || t.status === "converted")
        );

        // Se não tem trial registrado, não está ativo
        if (!trial) return false;

        // Se o cliente já pagou/converteu, o bot funciona livremente
        if (trial.status === "converted") return true;

        // Se for "active", checamos a data
        const now = new Date();
        const expires = new Date(trial.expiresAt);

        if (now > expires) {
            // Trial expirado
            trial.status = "expired";
            this.save();
            return false;
        }

        return true;
    }

    /**
     * Converte trial em cliente pagante
     */
    async convertTrial(clientId) {
        const trial = this.data.trials.find(
            (t) => t.clientId === clientId && t.status === "active"
        );

        if (trial) {
            trial.status = "converted";
            trial.convertedAt = new Date().toISOString();
            await this.save();
            console.log(`💰 Trial ${clientId} convertido em cliente pagante!`);
            return true;
        }

        return false;
    }

    // ==========================================
    // ESTATÍSTICAS
    // ==========================================

    /**
     * Retorna estatísticas gerais
     */
    getStats() {
        const today = new Date().toISOString().split("T")[0];

        return {
            totalConversations: Object.keys(this.data.conversations).length,
            totalAppointments: this.data.appointments.length,
            appointmentsToday: this.getAppointments({ date: today }).length,
            totalClients: Object.keys(this.data.clients).length,
            activeTrials: this.data.trials.filter((t) => t.status === "active")
                .length,
            convertedTrials: this.data.trials.filter(
                (t) => t.status === "converted"
            ).length,
        };
    }

    /**
     * Estatísticas de um cliente específico
     */
    getClientStats(clientId) {
        const appointments = this.getAppointments({ clientId });

        return {
            clientId,
            totalAppointments: appointments.length,
            confirmedAppointments: appointments.filter(
                (a) => a.status === "confirmado"
            ).length,
            cancelledAppointments: appointments.filter(
                (a) => a.status === "cancelado"
            ).length,
            lastAppointment: appointments.slice(-1)[0] || null,
        };
    }
}
