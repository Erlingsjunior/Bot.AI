# BotAI — Regras e Contexto do Projeto

> Arquivo de regras para o Projeto "BotAI" no Claude.
> Resgatado da conversa original de desenvolvimento ("Building a million-dollar business by year-end", última atualização em 11/11/2025).
> Leia este arquivo inteiro antes de responder qualquer coisa sobre o BotAI.

---

## 1. O que é o BotAI

O BotAI é um **chatbot que cria chatbots**. É uma plataforma SaaS white-label e multi-tenant de atendimento automatizado via WhatsApp para pequenos negócios e profissionais autônomos.

- Um **meta-bot** (o "representante oficial do BotAI") conversa com o dono do negócio, faz perguntas e, com as respostas, **gera automaticamente a configuração (JSON)** de um assistente virtual personalizado para aquele negócio.
- Esse assistente passa a atender os clientes do negócio no WhatsApp: tira dúvidas, informa preços e **agenda horários**.
- Um único servidor atende **vários negócios ao mesmo tempo**, cada um com seu assistente, nome, personalidade, serviços e regras.

### Público-alvo inicial (foco total no começo)
- Barbearias
- Salões de cabeleireiro (feminino)
- Psicólogos
- Acupunturistas
- Dentistas
- Clínicos gerais
- Manicures/pedicures

O core também precisa funcionar, sem mudanças, para restaurantes (reserva de mesa), estética, advocacia, contabilidade, fisioterapia etc.

### Modelo de negócio
- Trial grátis de **7 dias**, liberado na hora pelo próprio meta-bot.
- Depois do trial: **Setup único R$ 997** + **Mensalidade R$ 197/mês**.

---

## 2. Regras inegociáveis do dono do projeto

1. **Tudo 100% gratuito.** Não propor soluções pagas (Railway pago, APIs de LLM pagas, Evolution hospedado pago, Twilio etc.). Sempre buscar a alternativa grátis/open-source. Se só existir opção paga, dizer isso claramente e não empurrar.
2. **LLM local.** Nada de OpenAI/Anthropic API pagas. O modelo roda localmente no LM Studio.
3. **O core é genérico.** O `prompt-core.js` NUNCA pode citar termos de um ramo específico ("corte", "cabelo", "barba", "consulta"...). Termos específicos entram só via JSON do cliente + builder.
4. **Novo cliente = novo JSON.** Nenhum cliente novo pode exigir mudança de código.
5. **Isolamento total entre clientes.** Um assistente nunca pode mencionar serviços de outro negócio (ex.: psicóloga oferecendo barba). Isso é bug crítico.
6. **Trabalhar por etapas.** Ao fim de cada etapa, parar e alinhar o conhecimento com o Erling para que ele entenda tudo o que foi feito antes de seguir.
7. **Não supor o estado do código.** Antes de afirmar o que está pronto ou faltando, pedir para ver o arquivo atual (`cat`) ou a estrutura de pastas. O Erling corrige suposições erradas, então confirme primeiro.
8. **Arquivos completos.** Quando uma alteração for grande, reenviar o arquivo inteiro pronto para substituir, não trechos soltos.
9. **Terminal: Git Bash no Windows.** Comandos sempre em sintaxe Git Bash (caminhos tipo `/c/Users/...`), não PowerShell/CMD.
10. **Respostas em português.**

---

## 3. Stack

| Camada | Tecnologia |
|---|---|
| Runtime | Node.js (ES Modules, `import`/`export`) |
| LLM | **Qwen 2.5 14B** rodando no **LM Studio** (Local Server), acessado via SDK `openai` com `baseURL` local |
| LLM anterior (descartado) | meta-llama-3.1-8b-instruct (alucinava e misturava negócios) |
| WhatsApp | **Evolution API** (open source, Docker, integração `WHATSAPP-BAILEYS`, QR Code) |
| Túnel público (dev) | **Ngrok** (grátis) |
| Persistência | JSON em disco (`data/db.json`) |
| HTTP | API REST própria na porta 3000 |
| Config de clientes | Arquivos JSON em `src/config/clients/` |
| Produção futura (grátis) | Render.com free tier (Evolution + BotAI) ou Oracle Cloud free |

### Parâmetros do LLM
- Conversa: `temperature 0.3`, `max_tokens 600`, `top_p 0.9`
- Extração de dados: `temperature 0.1`, `max_tokens 400`
- Se houver contaminação de contexto: reduzir context length no LM Studio (8192 → 4096)

---

## 4. Arquitetura

```
CORE (genérico, imutável)          → src/config/prompt-core.js
   ↓
BUILDER (injeta dados do cliente)  → src/config/prompt-builder.js  ← lê clients/*.json
   ↓
PROMPT FINAL (personalizado por cliente)
   ↓
LLM local (Qwen 2.5 14B / LM Studio)
   ↓
VALIDATOR (limpa contaminação)     → response-validator.js
   ↓
WhatsApp (Evolution API)
```

### Fluxo de uma mensagem
```
WhatsApp → Evolution API → webhook (POST /api/webhook) → MessageController
  → client-mapper: telefone → clientId
  → PromptBuilder carrega/cacheia o JSON do cliente
  → LLM gera resposta
  → ResponseValidator limpa/valida
  → LLM extrai dados estruturados (JSON) do agendamento
  → Database salva
  → WhatsAppService envia resposta
```

### Estrutura de arquivos conhecida
```
BotAi/
├── .env                      # não vai para o Git
├── .env.example
├── package.json
├── docker-compose.yml        # Evolution API local
├── data/
│   └── db.json               # persistência (apagar = reset de conversas)
└── src/
    ├── config/
    │   ├── prompt-core.js        # CORE_RULES, CONVERSATION_FLOW, SITUATIONAL_RESPONSES, EXTRACTION_PROMPT
    │   ├── prompt-builder.js     # classe PromptBuilder
    │   ├── client-mapper.js      # getClientId(phone)
    │   └── clients/
    │       ├── default.json
    │       ├── dr-joao.json          # exemplo clínica médica
    │       ├── pizzaria-roma.json    # exemplo restaurante
    │       ├── botai-onboarding.json # o meta-bot
    │       └── ...                   # um JSON por cliente
    ├── controllers/
    │   └── message.js            # MessageController (multi-tenant)
    └── services/
        ├── llm.js                # LLMService: chat(), extract(), testConnection()
        ├── whatsapp.js           # WhatsAppService (Evolution API; tinha modo MOCK)
        ├── database.js           # Database (JSON)
        └── response-validator.js # ResponseValidator: validate(), isValid()
```
> Confirmar a estrutura real com o Erling antes de editar. A localização exata do `response-validator.js` deve ser verificada.

---

## 5. Componentes

### 5.1 `prompt-core.js` — o DNA imutável
Regras que valem para qualquer negócio:
- **Seja direto:** máximo 2 linhas por resposta, uma pergunta por vez, sem explicações e sem sugestões não pedidas.
- **Fluxo obrigatório:**
  1. Cumprimentar (se for a primeira mensagem)
  2. Identificar o que o cliente quer
  3. Coletar data e horário (na mesma pergunta)
  4. [Opcional] Escolher profissional
  5. Coletar nome completo
  6. Coletar telefone com DDD (11 dígitos)
  7. Confirmar
- **Placeholders genéricos:** `{TERM_SERVICE}`, `{TERM_ACTION}`, `{GREETING}`. Nunca usar termos de um ramo.
- **Situações especiais:**
  - Horário indisponível → oferecer **3 alternativas** na hora.
  - Cliente indeciso → listar opções sem explicar cada uma.
  - Pergunta de preço → "[Serviço] custa R$ X e dura Y. Te interessa?"
  - Cancelamento → resposta curta e cordial.
- Proibições explícitas contra mencionar serviços que não estão no JSON do cliente.
- `EXTRACTION_PROMPT`: prompt para extrair os dados do agendamento em JSON.

### 5.2 `prompt-builder.js` — motor de personalização
Classe `PromptBuilder`:
- `loadClient(clientId)` → lê `src/config/clients/{clientId}.json`
- `buildAgentPrompt()` → monta CORE + FLOW + identidade + negócio + serviços + profissionais + upsell + pagamentos + situacionais + terminologia
- `getTerminology(type)` → mapeia tipo de negócio para `{ service, action }`:
  - clínica médica → "tipo de consulta" / "agendar"
  - consultório → "consulta" / "marcar"
  - odontologia → "procedimento" / "agendar"
  - fisioterapia → "sessão" / "agendar"
  - salão de beleza → "serviço" / "agendar"
  - barbearia → "serviço" / "marcar"
  - manicure → "serviço" / "agendar"
  - estética → "procedimento" / "agendar"
  - restaurante / pizzaria → "reserva" / "fazer"
  - advocacia → "reunião" / "agendar"
  - contabilidade → "atendimento" / "marcar"
  - psicologia → "sessão" / "agendar"
  - default → "atendimento" / "agendar"
- Auxiliares: `formatDays`, `formatServices`, `buildProfessionalsSection`, `buildUpsellSection`, `getConfig`

### 5.3 `client-mapper.js`
`getClientId(phone)` → descobre qual cliente/config responde a cada número. Novos clientes do onboarding são adicionados aqui.

### 5.4 `message.js` — MessageController multi-tenant
- Não recebe mais `clientId` no construtor.
- Mantém cache `this.promptBuilders = {}` (um builder por cliente).
- `init()` inicializa o banco e testa o LLM uma vez (erro se o LM Studio não responder).
- `ensureClientLoaded(clientId)` carrega e cacheia o builder.
- `processMessage` → LLM → **ResponseValidator** → se a resposta continuar contaminada, usa a resposta segura: *"Desculpe, tive um problema. Pode reformular sua pergunta?"*
- Atenção: já houve bug de `const promptBuilder` declarado duas vezes no mesmo escopo. Reutilizar a variável.

### 5.5 `llm.js`
- SDK `openai` com `baseURL: process.env.LM_STUDIO_URL`, `apiKey: 'lm-studio'`
- `chat(messages, options)`, `extract(messages)` (pega o primeiro `{...}` da resposta e faz `JSON.parse`), `testConnection()`

### 5.6 `whatsapp.js`
- Axios com `baseURL` da Evolution e header `apikey`
- `send(phone, message)` formata o número (`@s.whatsapp.net`)
- Teve um modo **MOCK** que imprimia no terminal durante os testes

### 5.7 Upsell (vendas casadas)
Configurável por cliente (`upsell.enabled`). Deve sugerir só serviços do próprio cliente (ex.: barbearia → barba; psicóloga → terapia de casal).

---

## 6. Schema do JSON de cliente

```json
{
  "id": "barbearia-do-ze",
  "active": true,
  "business": {
    "name": "Barbearia do Zé",
    "type": "barbearia",
    "category": "estética",
    "phone": "5511999998888",
    "address": "Rua X, 123 - Cidade, UF",
    "description": "opcional"
  },
  "ai": {
    "name": "Bruno",
    "personality": "descontraído e amigável",
    "greeting": "E aí! Sou o Bruno, assistente da Barbearia do Zé. Bora agendar?"
  },
  "schedule": {
    "hours": { "start": "10:00", "end": "20:00" },
    "days": [1, 2, 3, 4, 5, 6],
    "interval": 30
  },
  "services": [
    { "id": "corte-masc", "name": "Corte masculino", "category": "Cabelo", "price": 40.0, "duration": 30, "emoji": "✂️" },
    { "id": "barba", "name": "Barba", "category": "Barba", "price": 30.0, "duration": 20, "emoji": "💈" }
  ],
  "professionals": { "enabled": false },
  "upsell": { "enabled": true },
  "payments": {
    "methods": ["Dinheiro", "PIX", "Cartão"],
    "requiresAdvance": false
  },
  "features": {
    "reminder24h": true,
    "collectCPF": false,
    "collectEmail": false
  }
}
```
- `schedule.days`: 0 = domingo … 6 = sábado
- `duration` em minutos, `price` em reais (0 para reservas sem custo)
- Exemplos de referência: `dr-joao.json` (clínica, aceita convênio, coleta CPF), `pizzaria-roma.json` (reservas, todos os dias 18h–23h)

---

## 7. Meta-bot de Onboarding (o "representante oficial do BotAI")

Config: `src/config/clients/botai-onboarding.json` (type `onboarding`, persona "prestativo, empolgante e profissional").

### Comportamento
1. Apresenta-se e oferece criar um assistente para o negócio do lead, com teste grátis de 7 dias.
2. Avisa que vai fazer várias perguntas para calibrar o assistente e que é **muito importante responder com a verdade, da forma mais fiel possível**.
3. Coleta, uma pergunta por vez:
   - Nome do negócio
   - Tipo de negócio
   - Serviços
   - Preço e duração de **cada** serviço
   - Dias e horário de atendimento
   - Endereço
   - Personalidade desejada
   - Nome do assistente
   - (se houver) profissionais, formas de pagamento, upsell
4. Gera o JSON do cliente → salva em `src/config/clients/` (identificado pelo telefone/slug) → adiciona ao `client-mapper` → ativa trial de 7 dias → envia o número para o lead testar na hora.
5. Ao final, apresenta os valores pós-trial (R$ 997 setup + R$ 197/mês).

### Exemplo de conversa (roteiro aprovado)
```
BotAI: 👋 Sou o BotAI, uma IA que cria assistentes virtuais para pequenos negócios.
       Quer que eu crie um assistente para o SEU negócio? Teste grátis por 7 dias! 😊
Lead:  Sim, quero ver!
BotAI: Primeira pergunta: qual o nome do seu negócio?
Lead:  Barbearia do Zé
BotAI: Que serviços você oferece?
Lead:  corte masculino, barba, sobrancelha
BotAI: Corte masculino: quanto custa e quanto tempo leva?
Lead:  40 reais, uns 30 minutos
...
BotAI: Que nome você quer dar ao seu assistente?
Lead:  Bruno
BotAI: PRONTO! 🎉 Criei o BRUNO, assistente da Barbearia do Zé.
       Manda uma mensagem para ele e veja funcionando!

[SISTEMA] gera barbearia-do-ze.json → cria instância → conecta número → ativa trial → envia credenciais
```

### Alternativa já discutida
Onboarding via Google Forms/Typeform → script converte as respostas em `clients/*.json`.

---

## 8. Setup WhatsApp gratuito (Evolution API + Ngrok)

### docker-compose.yml
```yaml
version: '3'
services:
  evolution-api:
    image: atendai/evolution-api:latest
    container_name: evolution_api
    restart: always
    ports:
      - "8080:8080"
    environment:
      - SERVER_URL=http://localhost:8080
      - AUTHENTICATION_API_KEY=<SUA_CHAVE>
      - DATABASE_ENABLED=true
      - DATABASE_PROVIDER=sqlite
      - DATABASE_CONNECTION_URI=file:./evolution.db
      - LOG_LEVEL=INFO
      - CONFIG_SESSION_PHONE_CLIENT=BotAI
      - CONFIG_SESSION_PHONE_NAME=Chrome
    volumes:
      - evolution_instances:/evolution/instances
      - evolution_store:/evolution/store
volumes:
  evolution_instances:
  evolution_store:
```

### Passos
1. `docker-compose up -d` → checar com `curl http://localhost:8080`
2. Túnel 1: `ngrok http 8080` (Evolution pública)
3. Criar instância: `POST /instance/create` com `{"instanceName":"botai","qrcode":true,"integration":"WHATSAPP-BAILEYS"}` (header `apikey`)
4. QR Code: `GET /instance/connect/botai` → escanear com o WhatsApp
5. Túnel 2: `ngrok http 3000` (BotAI público)
6. Webhook: `PUT /webhook/set/botai` com `{"url":"<url-botai>/api/webhook","enabled":true,"webhookByEvents":true,"events":["MESSAGES_UPSERT"]}`
7. `npm run dev` e mandar mensagem de outro WhatsApp

### .env
```bash
# LLM local
LM_STUDIO_URL=http://localhost:1234/v1
LM_STUDIO_MODEL=qwen2.5-14b-instruct

# Evolution API
EVOLUTION_API_URL=https://<url-ngrok-evolution>
EVOLUTION_API_KEY=<SUA_CHAVE>
EVOLUTION_INSTANCE=botai

NODE_ENV=development
PORT=3000
```
> Os nomes das variáveis da Evolution apareceram de duas formas na conversa (`EVOLUTION_URL` e `EVOLUTION_API_URL`). O `whatsapp.js` usa `EVOLUTION_API_URL`; padronizar nesse nome. Conferir o valor real de `LM_STUDIO_URL`/`LM_STUDIO_MODEL` no `.env` do Erling.

---

## 9. Testes e comandos úteis

```bash
npm run dev          # sobe o servidor (LM Studio precisa estar com Local Server ligado)
npm run test:chat    # chat de teste no terminal ("limpar" reseta, "sair" fecha)
```
- HTTP: `POST http://localhost:3000/api/message` com `{"phone":"11999999999","message":"Oi"}`
- Resetar conversa: `curl -X DELETE http://localhost:3000/api/conversation/<telefone>`
- Reset total: apagar `data/db.json`
- Números de teste usados: `11999998888` (barbearia), `11988887777` (psicóloga)
- Testar cada perfil com conversa limpa, um de cada vez, para verificar contaminação

---

## 10. Estado do projeto (na última conversa)

### ✅ Pronto e testado
- Multi-tenant (vários clientes no mesmo servidor)
- Integração com LLM local (Qwen 2.5 14B)
- Sistema de prompts: core + builder + JSON
- Agendamento: coleta, validação de horários, alternativas, confirmação
- Extração de dados em JSON estruturado
- Banco JSON persistente
- API REST
- Client mapper (telefone → config)
- Upsell
- Response validator contra contaminação entre negócios
- Testes com vários perfis (barbearia, psicóloga etc.)

### 🔄 Em andamento ou a confirmar com o Erling
- WhatsApp real via Evolution API + Ngrok (guia completo feito; confirmar se já está conectado)
- Meta-bot de onboarding (config `botai-onboarding.json` iniciada; confirmar até onde foi implementado)

### ❌ Falta
- Gerador automático de JSON a partir das respostas do onboarding (se ainda não estiver pronto)
- Sistema de trial: data de expiração, bloqueio após 7 dias, avisos de expiração
- Deploy 24/7 gratuito (Render.com free / Oracle Cloud free)
- Dashboard web (agendamentos, estatísticas, gerenciar configurações), prioridade baixa no MVP

### Ordem de trabalho combinada
Meta-bot de onboarding → WhatsApp real → Trial → Dashboard

---

## 11. Lições aprendidas
- Llama 3.1 8B "vazava" serviços de um negócio para outro. Foi limitação do modelo, não do código; a troca para **Qwen 2.5 14B** resolveu a maior parte.
- Mesmo com um bom modelo, manter o **ResponseValidator** como rede de segurança.
- O core precisa ser genérico de verdade: qualquer palavra de um ramo no core faz o bot "divagar" em outros ramos.
- Temperatura baixa (0.3 na conversa, 0.1 na extração) deixa o bot mais obediente.
