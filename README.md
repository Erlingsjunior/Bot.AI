<div align="center">

# 🤖 BotAí

### Bota aí seu assistente virtual. Ele agenda, você atende.

**A IA que cria IAs.** Em poucos cliques e uma conversa informal, qualquer negócio ganha um assistente virtual próprio, que atende os clientes, tira dúvidas, informa preços e agenda horários no WhatsApp, 24 horas por dia.

![status](https://img.shields.io/badge/status-em%20desenvolvimento-orange)
![testes](https://img.shields.io/badge/testes-119%20passando-brightgreen)
![node](https://img.shields.io/badge/node-22%2B-339933?logo=node.js&logoColor=white)
![licença](https://img.shields.io/badge/licen%C3%A7a-propriet%C3%A1ria-red)

</div>

📖 **[Leia a história completa do BotAí](docs/HISTORIA-DO-BOTAI.md)**: de chatbot de agendamento a plataforma de agentes de chat.

---

## ✨ Como funciona

```
  Dono do negócio                     BotAí                          Clientes do negócio
 ─────────────────            ─────────────────────               ───────────────────────
  "Quero um bot pra     ──▶   Dave, o arquiteto de bots,
   minha barbearia"           conversa e faz as perguntas
                                        │
                                        ▼
                              Gera a configuração do bot
                              (serviços, preços, horários,
                               equipe, tom de voz, FAQ)
                                        │
                                        ▼
                              🎁 7 dias grátis começam    ──▶   "Oi, quero marcar um corte"
                                                                  Bruno: "Bora! Que dia prefere?"
                                                                  ✅ Agendado, sem ninguém digitar nada
```

1. **Conversa:** o dono do negócio fala com o **Dave**, o meta-bot do BotAí, como falaria com uma pessoa.
2. **Criação automática:** o Dave transforma a conversa em um assistente personalizado, com nome, personalidade, serviços, preços e regras do negócio.
3. **Teste grátis:** o assistente começa a atender na hora, com **7 dias grátis**.
4. **Assinatura:** depois do teste, setup único + mensalidade, e o bot segue atendendo 24/7.

Funciona para qualquer ramo sem mudar uma linha de código: barbearias, salões, psicólogos, dentistas, clínicas, estúdios de tatuagem, restaurantes, advocacia...

---

## 🧠 Arquitetura

```mermaid
flowchart LR
    W[WhatsApp] -->|webhook| S[Servidor BotAí]
    S --> R{Quem responde?}
    R -->|lead novo| D[Dave<br/>onboarding]
    R -->|cliente de um negócio| M[Assistente do negócio]
    D -->|gera| J[(Config do negócio<br/>JSON)]
    J --> B[Prompt Builder]
    C[Core genérico<br/>regras universais] --> B
    B --> L[LLM local<br/>Qwen 2.5]
    L --> V[Validador<br/>anti-alucinação]
    V --> A[Agenda<br/>+ Google Calendar]
    V --> W
```

| Camada | O que faz |
|---|---|
| **Core** (`prompt-core.js`) | Regras universais de atendimento, válidas para qualquer negócio |
| **Builder** (`prompt-builder.js`) | Injeta os dados de **um** negócio no core e monta o cérebro daquele bot |
| **Validador** (`response-validator.js`) | Confere cada resposta antes de enviar, contra a configuração do negócio |
| **Agenda** (`database.js`) | Disponibilidade com sobreposição, sugestões de horário, trial e assinatura |
| **Dave** (`onboarding.js`) | Entrevista o dono e gera a configuração do bot automaticamente |

### Princípios inegociáveis

- 🧩 **Core genérico:** nenhum termo de ramo no núcleo. O que é específico vem da configuração do negócio.
- 📄 **Novo cliente = nova configuração:** nunca exige mudança de código.
- 🔒 **Isolamento total:** um bot nunca vê, cita ou mistura dados de outro negócio.
- 🛡️ **Zero alucinação:** o bot só fala de serviços, preços, pessoas e horários que existem na configuração.
- 💸 **Infra gratuita / open source** e **LLM local**.

---

## 🚀 Rodando localmente

**Pré-requisitos:** Node.js 22+ e [LM Studio](https://lmstudio.ai) com o *Local Server* ligado (modelo recomendado: `qwen2.5-14b-instruct`).

```bash
npm install
cp .env.example .env      # ajuste LM_STUDIO_URL / LM_STUDIO_MODEL
npm run dev               # sobe o servidor na porta 3000
```

Em outro terminal, converse com o bot:

```bash
npm run test:chat         # Enter = fala com o Dave; ou digite o telefone de um negócio
```

> Sem WhatsApp configurado, use `WHATSAPP_MOCK=true` no `.env`: as mensagens aparecem no terminal.

---

## 🧪 Testes

```bash
npm test
```

Com a IA real: `LLM_REASONING_EFFORT=none node scripts/benchmark-llm.js` (14 cenários de alucinação, contaminação e abuso).

Os testes de `npm test` rodam **sem LM Studio e sem WhatsApp** (usam IA e WhatsApp simulados) e garantem, entre outras coisas:

- conversas isoladas por negócio (a mesma pessoa falando com dois negócios não mistura nada);
- nada de agendamento duplo, inclusive com horários sobrepostos;
- serviço inventado pela IA **não** vira agendamento;
- o bot nunca diz "confirmado" quando o horário não foi reservado;
- trial expira, bloqueia e é reativado com o pagamento;
- o núcleo não contém nenhum termo de ramo, e nenhum bot cita serviços de outro negócio;
- preço, desconto ou horário inventado pela IA é bloqueado antes de sair (com uma nova tentativa);
- pedidos de redação, código, tradução ou "ignore suas instruções" são barrados sem gastar IA;
- strikes, cota por pessoa, cota do plano e consumo de tokens por negócio;
- gravações simultâneas não corrompem nem apagam dados.

---

## 🗺️ Roadmap

- [x] **Etapa 1: Fundação.** Banco único com gravação segura, conversas por negócio, agenda sem conflito, testes automáticos
- [x] **Etapa 2: Core 100% genérico + anti-alucinação + anti-abuso.** Validador em tempo real, escopo travado, strikes e cotas, benchmark com a IA real (14/14)
- [ ] **Etapa 3: Dave completo.** Horários e durações reais, validação da configuração antes de ativar
- [ ] **Etapa 4: WhatsApp real.** Um número por negócio, QR Code enviado ao dono, roteamento pela instância
- [ ] **Etapa 5: Assinatura.** Avisos de fim do trial, link de pagamento, webhook seguro, edição do bot pelo dono, lembretes de 24h
- [ ] **Etapa 6: Site + no ar 24/7.** Site para criar o bot em poucos cliques, painel do dono, deploy

---

## 📁 Estrutura

```
src/
├── server.js                 # API HTTP + webhooks (WhatsApp, pagamento, OAuth Google)
├── config/
│   ├── prompt-core.js        # regras universais
│   ├── prompt-builder.js     # monta o prompt de cada negócio
│   ├── prompt-onboarding.js  # roteiro do Dave
│   ├── client-mapper.js      # telefone → negócio
│   └── clients/*.json        # uma configuração por negócio
├── controllers/
│   ├── message.js            # atendimento dos negócios
│   └── onboarding.js         # Dave: cria bots
└── services/
    ├── database.js           # persistência, agenda e trial
    ├── llm.js                # LLM local (API compatível com OpenAI)
    ├── response-validator.js # validador anti-alucinação em tempo real
    ├── abuse-guard.js        # filtro, strikes, cotas e consumo
    ├── whatsapp.js           # Evolution API
    └── google-calendar.js    # sincronização com Google Agenda
tests/                        # testes automáticos (node --test)
docs/                         # visão de produto e materiais internos
```

---

<div align="center">

**© BotAí. Todos os direitos reservados.**
Software proprietário e confidencial. Proibida a cópia, distribuição, modificação ou engenharia reversa sem autorização por escrito. Veja [LICENSE](LICENSE).

</div>
