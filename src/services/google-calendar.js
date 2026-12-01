import { google } from "googleapis";
import path from "path";
import fs from "fs/promises";

export class GoogleCalendarService {
    constructor() {
        this.calendar = null;
        this.scopes = ["https://www.googleapis.com/auth/calendar"];
        this.keyFile = path.join(process.cwd(), "service-account.json");
        
        // OAuth2 Config (Placeholder - User must provide these)
        this.oauth2Config = {
            clientId: process.env.GOOGLE_CLIENT_ID || "YOUR_CLIENT_ID",
            clientSecret: process.env.GOOGLE_CLIENT_SECRET || "YOUR_CLIENT_SECRET",
            redirectUri: process.env.GOOGLE_REDIRECT_URI || "http://localhost:3001/auth/google/callback"
        };
    }

    async init() {
        // Tenta inicializar Service Account (Legado/Single Tenant)
        try {
            await fs.access(this.keyFile);
            const auth = new google.auth.GoogleAuth({
                keyFile: this.keyFile,
                scopes: this.scopes,
            });
            this.calendar = google.calendar({ version: "v3", auth });
            console.log("✅ Google Calendar Service (Service Account) inicializado!");
            return true;
        } catch {
            console.log("ℹ️  Service Account não encontrada. Operando em modo OAuth2 apenas.");
            return true;
        }
    }

    /**
     * Cria um cliente OAuth2
     */
    createOAuth2Client(tokens = null) {
        const { clientId, clientSecret, redirectUri } = this.oauth2Config;
        const oAuth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);

        if (tokens) {
            oAuth2Client.setCredentials(tokens);
        }

        return oAuth2Client;
    }

    /**
     * Gera URL de autenticação para um cliente específico
     */
    generateAuthUrl(clientId) {
        const oAuth2Client = this.createOAuth2Client();
        return oAuth2Client.generateAuthUrl({
            access_type: "offline", // Importante para receber refresh_token
            scope: this.scopes,
            state: clientId, // Passamos o ID do cliente no state para saber quem é no callback
            prompt: "consent" // Força gerar refresh_token
        });
    }

    /**
     * Troca o código pelo token
     */
    async getTokens(code) {
        const oAuth2Client = this.createOAuth2Client();
        const { tokens } = await oAuth2Client.getToken(code);
        return tokens;
    }

    /**
     * Obtém instância do Calendar para um cliente específico
     */
    getCalendarClient(auth) {
        return google.calendar({ version: "v3", auth });
    }

    /**
     * Lista eventos em um intervalo
     */
    async listEvents(calendarId, start, end, authTokens = null) {
        try {
            let calendarClient = this.calendar; // Default (Service Account)

            // Se tiver tokens, usa OAuth2
            if (authTokens) {
                const auth = this.createOAuth2Client(authTokens);
                calendarClient = this.getCalendarClient(auth);
            }

            if (!calendarClient) return [];

            const response = await calendarClient.events.list({
                calendarId: calendarId || "primary",
                timeMin: start.toISOString(),
                timeMax: end.toISOString(),
                singleEvents: true,
                orderBy: "startTime",
            });

            return response.data.items;
        } catch (error) {
            console.error("❌ Erro ao listar eventos:", error.message);
            return [];
        }
    }

    /**
     * Verifica disponibilidade
     */
    async checkAvailability(calendarId, date, time, duration = 60, authTokens = null) {
        const startDateTime = new Date(`${date}T${time}:00`);
        const endDateTime = new Date(startDateTime.getTime() + duration * 60000);

        const events = await this.listEvents(calendarId, startDateTime, endDateTime, authTokens);

        // Se tem algum evento colidindo, retorna falso
        return events.length === 0;
    }

    /**
     * Cria um evento
     */
    async createEvent(calendarId, eventData, authTokens = null) {
        try {
            let calendarClient = this.calendar;

            if (authTokens) {
                const auth = this.createOAuth2Client(authTokens);
                calendarClient = this.getCalendarClient(auth);
            }

            if (!calendarClient) return null;

            const { summary, description, start, end } = eventData;

            const event = {
                summary,
                description,
                start: {
                    dateTime: start,
                    timeZone: "America/Sao_Paulo",
                },
                end: {
                    dateTime: end,
                    timeZone: "America/Sao_Paulo",
                },
            };

            const response = await calendarClient.events.insert({
                calendarId: calendarId || "primary",
                resource: event,
            });

            console.log("✅ Evento criado no Google Calendar:", response.data.htmlLink);
            return response.data;
        } catch (error) {
            console.error("❌ Erro ao criar evento:", error.message);
            return null;
        }
    }
}
