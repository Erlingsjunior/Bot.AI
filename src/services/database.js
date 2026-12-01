import fs from "fs/promises";
import path from "path";
import { GoogleCalendarService } from "./google-calendar.js";

const DEFAULT_DB_FILE = process.env.BOTAI_DB_FILE || "./data/db.json";
const DEFAULT_DURATION = 60; // minutos, quando o serviço não informa

/**
 * Identificador de contato: telefone vira só dígitos ("(11) 9..." = "119...");
 * sessão web ("web-a1b2c3") é preservada, para dois visitantes nunca se misturarem.
 */
export function contactKey(phone) {
    const s = String(phone ?? "");
    return /[a-z]/i.test(s) ? s.toLowerCase().replace(/[^a-z0-9-]/g, "") : s.replace(/\D/g, "");
}

/**
 * Converte "HH:MM" em minutos desde 00:00
 */
function toMinutes(time) {
    const [h, m] = String(time).split(":").map(Number);
    return h * 60 + (m || 0);
}

/**
 * Converte minutos desde 00:00 em "HH:MM"
 */
function toTime(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export class Database {
    /**
     * @param {string} filePath - caminho do arquivo JSON (testes usam um arquivo temporário)
     */
    constructor(filePath = DEFAULT_DB_FILE) {
        this.filePath = filePath;
        this.data = Database.emptyData();
        this.initialized = false;
        this.calendar = new GoogleCalendarService();

        // Fila de gravação: garante que duas gravações nunca se atropelem
        this.saveQueue = Promise.resolve();
    }

    static emptyData() {
        return {
            conversations: {}, // { "clientId:telefone": [mensagens] }
            appointments: [], // Array de agendamentos
            clients: {}, // { "clientId": config }
            trials: [], // Trials
            abuse: {}, // { "clientId:telefone": { strikes, blockedUntil, day, dayCount } }
            usage: {}, // { clientId: { "YYYY-MM": { messages, promptTokens, completionTokens, blocked } } }
            onboardings: {}, // sessões do Dave: { id: { sheet, stage, history, ... } }
        };
    }

    /**
     * Inicializa o banco de dados (pode ser chamado várias vezes, só carrega uma)
     */
    async init() {
        if (this.initialized) return;

        try {
            const content = await fs.readFile(this.filePath, "utf8");
            this.data = { ...Database.emptyData(), ...JSON.parse(content) };
            console.log("✅ Banco de dados carregado");
            console.log(
                `📊 ${Object.keys(this.data.conversations).length} conversas`
            );
            console.log(`📅 ${this.data.appointments.length} agendamentos`);
        } catch (error) {
            if (error.code !== "ENOENT") {
                // Arquivo existe mas está corrompido: NÃO sobrescrever, avisar
                throw new Error(
                    `Banco de dados ilegível (${this.filePath}): ${error.message}`
                );
            }
            console.log("📝 Criando novo banco de dados...");
            await this.save();
        }

        await this.calendar.init();
        this.initialized = true;
    }

    /**
     * Salva no disco (em fila e de forma atômica: grava em .tmp e renomeia)
     */
    save() {
        this.saveQueue = this.saveQueue
            .catch(() => {})
            .then(async () => {
                const dir = path.dirname(this.filePath);
                const tmp = `${this.filePath}.tmp`;
                await fs.mkdir(dir, { recursive: true });
                await fs.writeFile(tmp, JSON.stringify(this.data, null, 2));
                await fs.rename(tmp, this.filePath);
            })
            .catch((error) => {
                console.error("❌ Erro ao salvar:", error.message);
            });
        return this.saveQueue;
    }

    // ==========================================
    // CONVERSAS (separadas por negócio)
    // ==========================================

    /**
     * Chave da conversa: a mesma pessoa falando com dois negócios
     * tem duas conversas diferentes (isolamento entre clientes).
     */
    static conversationKey(clientId, phone) {
        return `${clientId}:${contactKey(phone)}`;
    }

    /**
     * Busca histórico de conversa (retorna uma cópia)
     */
    getConversation(clientId, phone) {
        const key = Database.conversationKey(clientId, phone);
        return [...(this.data.conversations[key] || [])];
    }

    /**
     * Salva conversa
     */
    async saveConversation(clientId, phone, messages) {
        const key = Database.conversationKey(clientId, phone);
        this.data.conversations[key] = messages;
        await this.save();
    }

    /**
     * Limpa conversa (para recomeçar)
     */
    async clearConversation(clientId, phone) {
        const key = Database.conversationKey(clientId, phone);
        delete this.data.conversations[key];
        await this.save();
        console.log(`🗑️  Conversa ${key} limpa`);
    }

    /**
     * Lista todas as conversas ativas
     */
    getAllConversations() {
        return Object.keys(this.data.conversations).map((key) => {
            const [clientId, phone] = key.includes(":")
                ? key.split(":")
                : [null, key];
            return {
                clientId,
                phone,
                messageCount: this.data.conversations[key].length,
                lastMessage: this.data.conversations[key].slice(-1)[0],
            };
        });
    }

    // ==========================================
    // AGENDAMENTOS
    // ==========================================

    /**
     * Salva um novo agendamento
     */
    async saveAppointment(appointment) {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

        const newAppointment = {
            id,
            ...appointment,
            duracao: appointment.duracao || DEFAULT_DURATION,
            createdAt: new Date().toISOString(),
            status: "confirmado",
        };

        this.data.appointments.push(newAppointment);
        await this.save();

        console.log("✅ Agendamento salvo no DB:", id);

        // Tentar salvar no Google Calendar
        const clientConfig = this.getClientConfig(appointment.clientId);
        if (clientConfig?.features?.googleCalendar && clientConfig.googleRefreshToken) {
            console.log("📅 Sincronizando com Google Calendar...");

            const startDateTime = `${appointment.data}T${appointment.hora}:00`;
            const endDateTime = new Date(
                new Date(startDateTime).getTime() +
                    newAppointment.duracao * 60000
            ).toISOString();

            const servicos = (appointment.servicos || []).join(", ");
            const eventData = {
                summary: `${appointment.nome} - ${servicos}`,
                description: `Cliente: ${appointment.nome}\nTelefone: ${appointment.telefone}\nServiços: ${servicos}\nProfissional: ${appointment.profissional || "Não especificado"}`,
                start: startDateTime,
                end: endDateTime,
            };

            const calendarId = clientConfig.googleCalendarId || "primary";
            await this.calendar.createEvent(calendarId, eventData, {
                refresh_token: clientConfig.googleRefreshToken,
            });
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
     * Verifica se o intervalo [time, time+duration) está livre para o negócio.
     * Considera sobreposição (não só horário idêntico).
     */
    async checkAvailability(date, time, clientId = "default", duration = DEFAULT_DURATION) {
        const start = toMinutes(time);
        const end = start + duration;

        // 1. Checar DB local (só agendamentos DESTE negócio)
        const conflict = this.data.appointments.find((a) => {
            if (a.clientId !== clientId) return false;
            if (a.data !== date) return false;
            if (a.status !== "confirmado") return false;
            const aStart = toMinutes(a.hora);
            const aEnd = aStart + (a.duracao || DEFAULT_DURATION);
            return aStart < end && start < aEnd;
        });

        if (conflict) {
            console.log(`⏰ Horário ${date} ${time} ocupado no DB local`);
            return false;
        }

        // 2. Checar Google Calendar (se o negócio conectou)
        const clientConfig = this.getClientConfig(clientId);
        if (clientConfig?.features?.googleCalendar && clientConfig.googleRefreshToken) {
            const calendarId = clientConfig.googleCalendarId || "primary";
            const isFree = await this.calendar.checkAvailability(
                calendarId,
                date,
                time,
                duration,
                { refresh_token: clientConfig.googleRefreshToken }
            );

            if (!isFree) {
                console.log(`⏰ Horário ${date} ${time} ocupado no Google Calendar`);
                return false;
            }
        }

        return true;
    }

    /**
     * Gera até 3 horários alternativos disponíveis no mesmo dia,
     * respeitando o horário de funcionamento do negócio.
     *
     * @param {object} options - { duration, hours: { start, end }, interval }
     */
    async getSuggestedTimes(date, requestedTime, clientId = "default", options = {}) {
        const duration = options.duration || DEFAULT_DURATION;
        const open = toMinutes(options.hours?.start || "09:00");
        const close = toMinutes(options.hours?.end || "18:00");
        const step = options.interval || 30;
        const requested = toMinutes(requestedTime);

        // Candidatos dentro do expediente, ordenados por proximidade do pedido
        const candidates = [];
        for (let t = open; t + duration <= close; t += step) {
            if (t !== requested) candidates.push(t);
        }
        candidates.sort(
            (a, b) => Math.abs(a - requested) - Math.abs(b - requested) || a - b
        );

        const suggestions = [];
        for (const t of candidates) {
            const timeStr = toTime(t);
            if (await this.checkAvailability(date, timeStr, clientId, duration)) {
                suggestions.push({ time: timeStr, date });
            }
            if (suggestions.length === 3) break;
        }

        suggestions.sort((a, b) => toMinutes(a.time) - toMinutes(b.time));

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
        const existing = this.data.clients[clientId];
        this.data.clients[clientId] = {
            ...config,
            createdAt: existing?.createdAt || config.createdAt || new Date().toISOString(),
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
     * Inicia um trial de 7 dias (se já existir um, não cria outro)
     */
    async startTrial(clientId, phone, days = 7) {
        const existing = this.data.trials.find((t) => t.clientId === clientId);
        if (existing) {
            console.log(`ℹ️  ${clientId} já tem trial (${existing.status})`);
            return existing;
        }

        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + days);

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
        const trial = this.data.trials.find(
            (t) =>
                t.clientId === clientId &&
                (t.status === "active" || t.status === "converted")
        );

        if (!trial) return false;
        if (trial.status === "converted") return true;

        if (new Date() > new Date(trial.expiresAt)) {
            trial.status = "expired";
            this.save(); // fica na fila de gravação
            return false;
        }

        return true;
    }

    /**
     * Converte trial em cliente pagante
     */
    async convertTrial(clientId) {
        const trial = this.data.trials.find(
            (t) =>
                t.clientId === clientId &&
                (t.status === "active" || t.status === "expired")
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

// ==========================================
// INSTÂNCIA ÚNICA (todo o sistema usa a mesma)
// ==========================================

let sharedDatabase = null;

/**
 * Retorna o banco compartilhado. Servidor e controllers DEVEM usar isto,
 * nunca `new Database()`, para não terem cópias diferentes dos dados.
 */
export function getDatabase() {
    if (!sharedDatabase) {
        sharedDatabase = new Database();
    }
    return sharedDatabase;
}
