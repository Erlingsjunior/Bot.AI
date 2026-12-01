import {
    CORE_RULES,
    CONVERSATION_FLOW,
    SITUATIONAL_RESPONSES,
} from "./prompt-core.js";
import fs from "fs/promises";
import path from "path";

export class PromptBuilder {
    constructor() {
        this.config = null;
    }

    async loadClient(clientId) {
        const configPath = path.join(
            process.cwd(),
            "src",
            "config",
            "clients",
            `${clientId}.json`
        );

        try {
            const content = await fs.readFile(configPath, "utf8");
            this.config = JSON.parse(content);

            // MERGE COM DB.JSON (para pegar tokens atualizados)
            try {
                const dbContent = await fs.readFile("./data/db.json", "utf8");
                const dbData = JSON.parse(dbContent);
                const clientDbConfig = dbData.clients[clientId];
                
                if (clientDbConfig && clientDbConfig.googleRefreshToken) {
                    this.config.googleRefreshToken = clientDbConfig.googleRefreshToken;
                    this.config.features = this.config.features || {};
                    this.config.features.googleCalendar = true;
                    console.log("🔑 Token do Google Calendar carregado do DB");
                }
            } catch (dbError) {
                console.warn("⚠️  Não foi possível carregar dados extras do DB:", dbError.message);
            }

            console.log(
                `✅ Configuração carregada: ${this.config.business.name}`
            );
            return true;
        } catch (error) {
            console.error(`❌ Erro ao carregar config: ${clientId}`);
            return false;
        }
    }

    buildAgentPrompt() {
        if (!this.config) throw new Error("Config não carregada");

        const c = this.config;

        // Definir terminologia baseada no tipo de negócio
        const terminology = this.getTerminology(
            c.business.type,
            c.business.category
        );

        return `${CORE_RULES}

${CONVERSATION_FLOW}

# IDENTIDADE
Você é ${c.ai.name}, assistente virtual de ${c.business.name}.
Tipo de negócio: ${c.business.type}
Personalidade: ${c.ai.personality}

# APRESENTAÇÃO (Primeira Mensagem)
"${c.ai.greeting}"

# INFORMAÇÕES DO NEGÓCIO
- Nome: ${c.business.name}
- Endereço: ${c.business.address}
- Telefone: ${c.business.phone}
- Horário: ${c.schedule.hours.start} às ${c.schedule.hours.end}
- Dias: ${this.formatDays(c.schedule.days)}

# SERVIÇOS DISPONÍVEIS
${this.formatServices(c.services)}

${c.professionals.enabled ? this.buildProfessionalsSection() : ""}

${c.upsell.enabled ? this.buildUpsellSection() : ""}

# FORMAS DE PAGAMENTO
${c.payments.methods.join(", ")}

${SITUATIONAL_RESPONSES}

# TERMINOLOGIA (Use quando o prompt mencionar)
Quando ver {TERM_SERVICE}, use: "${terminology.service}"
Quando ver {TERM_ACTION}, use: "${terminology.action}"
Quando ver {GREETING}, use a saudação acima

Exemplo:
- Template: "Qual {TERM_SERVICE} você quer {TERM_ACTION}?"
- Sua resposta: "Qual ${terminology.service} você quer ${terminology.action}?"
`;
    }

    /**
     * Define terminologia baseada no tipo de negócio
     */
    getTerminology(businessType, category) {
        const types = {
            // BELEZA & ESTÉTICA
            barbearia: {
                service: "serviço",
                action: "marcar",
            },
            "salão masculino": {
                service: "serviço",
                action: "marcar",
            },
            "salão feminino": {
                service: "serviço",
                action: "agendar",
            },
            cabeleireiro: {
                service: "serviço",
                action: "agendar",
            },
            manicure: {
                service: "serviço",
                action: "agendar",
            },
            esmalteria: {
                service: "serviço",
                action: "marcar",
            },

            // SAÚDE & BEM-ESTAR
            psicólogo: {
                service: "sessão",
                action: "agendar",
            },
            psicologia: {
                service: "sessão",
                action: "marcar",
            },
            acupuntura: {
                service: "sessão",
                action: "agendar",
            },
            acupunturista: {
                service: "atendimento",
                action: "marcar",
            },

            // ODONTOLOGIA
            dentista: {
                service: "procedimento",
                action: "agendar",
            },
            odontologia: {
                service: "consulta",
                action: "marcar",
            },
            "consultório odontológico": {
                service: "atendimento",
                action: "agendar",
            },

            // MEDICINA GERAL
            "clínico geral": {
                service: "consulta",
                action: "agendar",
            },
            "clínica médica": {
                service: "consulta",
                action: "marcar",
            },
            médico: {
                service: "consulta",
                action: "agendar",
            },

            // FALLBACK
            default: {
                service: "atendimento",
                action: "agendar",
            },
        };

        const type = businessType ? businessType.toLowerCase() : "default";
        return types[type] || types["default"];
    }

    buildProfessionalsSection() {
        const p = this.config.professionals;

        // SE NÃO ESTÁ HABILITADO, RETORNA VAZIO
        if (!p.enabled) {
            return `
# PROFISSIONAIS
ATENÇÃO: Este negócio NÃO tem múltiplos profissionais.
❌ NÃO pergunte sobre profissionais
❌ NÃO mencione nomes de profissionais
❌ NÃO invente profissionais
`;
        }

        // SE NÃO TEM LISTA, RETORNA VAZIO
        if (!p.list || p.list.length === 0) {
            return "";
        }

        return `
# PROFISSIONAIS DISPONÍVEIS
${p.list
    .map(
        (prof) =>
            `- ${prof.name}${prof.specialty ? ` (${prof.specialty})` : ""}`
    )
    .join("\n")}

${
    p.allowChoice
        ? `
Após coletar o horário, pergunte:
"${p.question || "Prefere algum profissional específico?"}"

Liste APENAS os nomes acima.
`
        : ""
}
`;
    }

    buildUpsellSection() {
        const u = this.config.upsell;

        // SE NÃO HABILITADO, BLOQUEAR COMPLETAMENTE
        if (!u.enabled) {
            return `
# UPSELL
ATENÇÃO: Este negócio NÃO tem upsell habilitado.
❌ NÃO ofereça serviços adicionais
❌ NÃO sugira outros produtos/serviços
❌ NÃO mencione serviços que não estão na lista principal
`;
        }

        let text = `# ESTRATÉGIA DE UPSELL\n`;
        text += `Mensagem padrão: "${u.message}"\n\n`;
        text += `IMPORTANTE: Sugira APENAS serviços da lista abaixo!\n\n`;

        if (u.rules && u.rules.length) {
            text += `Regras específicas:\n`;
            u.rules.forEach((rule) => {
                const mainService = this.config.services.find(
                    (s) => s.id === rule.if_service
                );
                const suggestions = rule.suggest
                    .map((id) => this.config.services.find((s) => s.id === id))
                    .filter(Boolean);

                if (mainService && suggestions.length) {
                    text += `- Se cliente escolher "${
                        mainService.name
                    }", sugerir APENAS: ${suggestions
                        .map((s) => s.name)
                        .join(", ")}\n`;
                }
            });

            text += `\nNUNCA sugira serviços que não estão listados acima!\n`;
        } else {
            text += `Não há regras de upsell configuradas. NÃO ofereça nada adicional.\n`;
        }

        return text;
    }

    formatServices(services) {
        const byCategory = {};

        services.forEach((service) => {
            if (!byCategory[service.category]) {
                byCategory[service.category] = [];
            }
            byCategory[service.category].push(service);
        });

        let text = "";
        for (const [category, items] of Object.entries(byCategory)) {
            text += `\n${category}:\n`;
            items.forEach((s) => {
                text += `${s.emoji || "•"} ${s.name}: R$ ${s.price.toFixed(
                    2
                )} (${s.duration}min)\n`;
                if (s.description) {
                    text += `  ${s.description}\n`;
                }
            });
        }

        return text;
    }

    formatDays(days) {
        const dayNames = [
            "Domingo",
            "Segunda",
            "Terça",
            "Quarta",
            "Quinta",
            "Sexta",
            "Sábado",
        ];
        return days.map((d) => dayNames[d]).join(", ");
    }

    buildExtractionPrompt() {
        const today = new Date().toISOString().split("T")[0];
        const tomorrow = new Date(Date.now() + 86400000)
            .toISOString()
            .split("T")[0];

        return `Você é um extrator de dados. Analise a conversa COMPLETA e extraia TODOS os dados mencionados.

RETORNE APENAS JSON VÁLIDO. SEM TEXTO ADICIONAL.

FORMATO OBRIGATÓRIO:
{
  "nome": "string ou null",
  "telefone": "string ou null",
  "servicos": ["array de IDs"],
  "data": "YYYY-MM-DD ou null",
  "hora": "HH:MM ou null",
  ${
      this.config.professionals.enabled
          ? '"profissional": "string ou null",'
          : ""
  }
  ${this.config.features.collectEmail ? '"email": "string ou null",' : ""}
  "status": "completo ou incompleto"
}

REGRAS CRÍTICAS:

1. NOME:
   - Extrair nome completo mencionado
   - Ex: "meu nome é João Silva" → "João Silva"
   - Ex: "me chamo Maria" → "Maria"
   - Ex: "sou o Carlos" → "Carlos"

2. TELEFONE:
   - APENAS números, SEM formatação
   - 11 dígitos (com DDD)
   - Ex: "19 99456-7834" → "19994567834"
   - Ex: "(11) 98888-7777" → "11988887777"
   - Ex: "11 9 8888-7777" → "11988887777"

3. SERVIÇOS (IDs disponíveis):
${this.config.services.map((s) => `   - "${s.id}": ${s.name}`).join("\n")}
   
   COMO IDENTIFICAR:
   - "corte" ou "corte de cabelo" → ["corte-masc"]
   - "barba" → ["barba"]
   - "corte e barba" ou "corte + barba" ou "corte com barba" → ["corte-barba"]
   - "sobrancelha" → ["sobrancelha"]
   
   Se cliente pediu múltiplos separados: ["corte-masc", "barba"]

4. DATA:
   - Formato: YYYY-MM-DD
   - ATENÇÃO: Procure em TODA a conversa, não só na última mensagem
   - Data atual: ${today}
   - "hoje" → "${today}"
   - "amanhã" → "${tomorrow}"
   - "segunda", "terça", etc → calcular próxima ocorrência
   - "08/11" → "2025-11-08"
   - "dia 15" → "2025-11-15" (mês atual)
   
   IMPORTANTE: Se data foi mencionada em mensagem anterior, USE ela mesmo que não esteja na última mensagem.

5. HORA:
   - Formato 24h: HH:MM
   - ATENÇÃO: Procure em TODA a conversa, não só na última mensagem
   - "14h" → "14:00"
   - "14h30" → "14:30"
   - "2 da tarde" → "14:00"
   - "meio dia" → "12:00"
   - "por volta das 14h30" → "14:30"
   - "às 15h30" → "15:30"
   
   IMPORTANTE: Se hora foi mencionada em mensagem anterior, USE ela mesmo que não esteja na última mensagem.

6. STATUS:
   - "completo" = tem TODOS: nome + telefone + serviço + data + hora
   - "incompleto" = falta algum dado obrigatório

EXEMPLOS VÁLIDOS:

Conversa:
User: "Quero corte hoje às 14h"
Bot: "Qual seu nome?"
User: "João Silva"
Bot: "Telefone?"
User: "11999998888"

JSON:
{
  "nome": "João Silva",
  "telefone": "11999998888",
  "servicos": ["corte-masc"],
  "data": "${today}",
  "hora": "14:00",
  ${this.config.professionals.enabled ? '"profissional": null,' : ""}
  "status": "completo"
}

Conversa:
User: "Pode ser hoje? por volta das 14h30?"
Bot: "Qual seu nome?"
User: "Tadeus Posterius"
Bot: "Telefone?"
User: "19 9945678345"
Bot: "Quer adicionar barba?"
User: "pode ser corte com barba"

JSON:
{
  "nome": "Tadeus Posterius",
  "telefone": "19994567834",
  "servicos": ["corte-barba"],
  "data": "${today}",
  "hora": "14:30",
  ${this.config.professionals.enabled ? '"profissional": null,' : ""}
  "status": "completo"
}

IMPORTANTE:
- Leia a conversa INTEIRA, não só a última mensagem
- Se data/hora foram mencionadas antes, USE elas
- Retorne SOMENTE o JSON, sem explicações
- SEM \`\`\`json, SEM texto adicional
- SEM comentários no JSON`;
    }

    getConfig() {
        return this.config;
    }
}
