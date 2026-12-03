# BotAí — Regras e Contexto do Projeto

> Leia este arquivo inteiro antes de responder qualquer coisa sobre o BotAí.
> Versão 2 — revisada em 01/12/2026, no resgate do projeto. A v1 (conversa original de 11/11/2025) está no histórico do Git.

---

## 1. O que é o BotAí

> **Posicionamento (Erling, 01/12/2026):** o BotAí **não é um chatbot de atendimento; é o primeiro chatbot criador de chatbots.** "Ele entende tudo o que você precisa": a pessoa conta o que quer melhorar no site, no comércio ou na empresa, e ele cria um chatbot personalizado para essa necessidade. Todo texto (site, Marina, Dave) segue isso.

O BotAí é **uma IA que cria IAs**: um **site** onde qualquer negócio (empresa, comércio, autônomo, o que for) cria, em poucos cliques e uma conversa informal, um **assistente virtual de WhatsApp personalizado**.

### Fluxo do produto (visão aprovada)

1. **Site simples e tecnológico.** A pessoa informa:
   - nome da empresa
   - suas dificuldades (o que ela quer resolver no atendimento)
   - o número de WhatsApp em que o bot vai atender
2. **Conversa com o Dave** (o meta-bot, no próprio site). Ele bate papo de forma informal e vai coletando o necessário: ramo, produtos/serviços, preços, durações, horários, endereço, equipe, formas de pagamento, regras, tom de voz, FAQ, e o **nome que a pessoa quer dar ao bot**.
3. **Criação automática.** No fim, o sistema gera o bot personalizado, com o nome pedido, **no número que ela informou**.
   - **Catálogo por planilha:** conforme o ramo, o site oferece um modelo (CSV) para baixar: produtos (nome, descrição, preço), cardápio (sabor, ingredientes, preço por tamanho), procedimentos (duração, preço, convênio) etc. O dono preenche e envia; o sistema revisa sozinho e aponta, linha por linha, o que corrigir.
   - **Teste interno automático:** antes de mostrar ao dono, o sistema testa o bot criado (preços, serviço inexistente, dia fechado, fora do escopo). Só segue se passar.
   - **Test-drive do dono:** o dono conversa com o bot como se fosse cliente. Se ele aprovar, segue para o pagamento; se não, diz o que mudar e o Dave ajusta.
4. **Conexão do número.** Só pela **API oficial do WhatsApp** (ver seção 8). O dono autoriza o número pelo cadastro oficial da Meta, guiado pelo Dave. É o único passo manual, e não dá para eliminar.
5. **Teste grátis de 7 dias.** O bot já atende os clientes dela: conversa, tira dúvidas (FAQ), fala dos produtos, informa preços, agenda e marca compromissos.
   - **Pagamento só por PIX.** Ao fim dos 7 dias, o dono entra no site e paga o PIX.
   - **Fase de testes (atual, sem CNPJ e sem gateway):** `PAYMENT_MODE=simulado` — o botão "Pagar" confirma na hora e **nada é cobrado** (só para testar o fluxo). Alternativa `pix-manual`: O site mostra a chave PIX do Erling e o valor; o Erling confirma o recebimento num painel e o bot é liberado. Depois, com CNPJ ou gateway que aceite CPF, a confirmação passa a ser automática (webhook) sem mudar o resto.
   - Primeiro pagamento: valor do plano **proporcional ao restante do primeiro mês** (o mês menos os 7 dias grátis; ex.: R$ 149 × 23/30 ≈ R$ 114). Depois, mensalidade cheia, também por PIX.
   - **Não pagou, o bot desliga** (pausa; volta na hora em que o PIX cair). Avisos ao dono antes do vencimento.
   - **Cancelar é simplesmente não pagar.** Sem multa, sem fidelidade, sem restrição.
6. **Cobrança.** Depois de 7 dias: assinatura mensal a partir de **R$ 149** (plano Bot). O preço sobe conforme a **complexidade** do bot e o **volume de mensagens**, calculados automaticamente (tabela em `docs/precificacao-e-protecao.md`). Pagamento por PIX no site; sem pagamento, o bot pausa; pagou, volta na hora.

Cada bot é **individual**: configuração, dados, conversas e agenda isolados. Mas **todos rodam no nosso servidor**. O cliente usa o serviço e nunca recebe código.

### Público-alvo inicial
Barbearias, salões, psicólogos, acupunturistas, dentistas, clínicos gerais, manicures. O core precisa funcionar **sem mudanças** para qualquer outro ramo (restaurantes, estética, tatuagem, advocacia, contabilidade, comércio, etc.).

---

## 2. Regras inegociáveis

1. **Infra 100% gratuita.** Nada de servidores ou serviços pagos (Railway pago, Twilio, Evolution hospedado pago). Sempre buscar a alternativa grátis ou open source. Se só existir opção paga, dizer isso claramente e não empurrar.
   - **Exceções aceitas:** (a) taxa por transação do gateway de pagamento; (b) API do Claude por token (regra 2), sempre com teto de gasto; (c) **tarifas da Meta pelo WhatsApp oficial** e envio de e-mail (ex.: Amazon SES), **embutidas na mensalidade** do cliente. Todas só crescem junto com a receita.
2. **LLM: local ou API do Claude, paga por token.** Em 01/12/2026 o Erling liberou usar a API do Claude e pagar por token. Desenvolvimento e testes continuam no LLM local (grátis). O modelo de produção é escolhido pelo benchmark e pela conta de custo em `docs/precificacao-e-protecao.md`. **Todo uso pago tem teto** (ver regra 7).
3. **Core genérico.** `prompt-core.js`, prompts de extração e validador **nunca** citam termos de um ramo específico (corte, barba, cabelo, consulta, pizza...), **nem em exemplos**. Termo específico só entra via JSON do cliente + builder. *(Foi a principal causa de contaminação na v1.)*
4. **Novo cliente = nova configuração.** Nenhum cliente novo exige mudança de código.
5. **Isolamento total entre clientes.** Um bot nunca menciona, vê ou mistura dados, serviços ou conversas de outro negócio. Bug crítico.
6. **Zero alucinação.** O bot só fala de serviços, preços, profissionais, horários, descontos e políticas que **existem na configuração**. O que não está lá: "não tenho essa informação" ou "não oferecemos". Isso é garantido por código (validador), não só pelo prompt.
7. **Escopo travado e custo com teto.** O bot de um negócio só faz o trabalho daquele negócio; ninguém usa o bot como assistente geral às nossas custas. Proteção em camadas: filtro antes da IA, escopo no prompt, strikes por telefone, limite de resposta, limite de histórico, cota por pessoa, por plano e teto global de gasto. Detalhes em `docs/precificacao-e-protecao.md`.
8. **Código fechado.**
   - Repositório **privado** assim que o produto tiver clientes. *(Hoje está público por decisão do Erling em 01/12/2026.)*
   - Toda a lógica, os prompts e as configs ficam **só no servidor**. O site (navegador) é só uma tela: não leva prompt, regra de negócio nem chave.
   - Sem source maps em produção, sem chaves no front, `LICENSE` proprietária, `package.json` com `"private": true`.
   - Nenhum cliente recebe código ou cópia do bot.
9. **Pagamento só por PIX** (manual na fase de testes; por gateway depois). Sem cartão de crédito. O BotAí nunca pede nem guarda dados bancários ou de cartão; guarda só o ID da cobrança e o status (pago/pendente).
10. **Dados pessoais protegidos (LGPD).** Conversas, telefones, nomes e configs de clientes reais **nunca** vão para o Git nem para logs públicos. Configs reais geradas pelo onboarding ficam fora do repositório.
11. **Testes obrigatórios.** Toda correção ou funcionalidade vem com teste. `npm test` precisa passar antes de qualquer commit. Bug de contaminação ou alucinação vira teste para nunca voltar.
12. **Trabalhar por etapas.** Ao fim de cada etapa, parar e explicar ao Erling o que foi feito, passo a passo, antes de seguir.
13. **Não supor o estado do código.** Ler o arquivo atual antes de afirmar o que está pronto ou faltando.
14. **Arquivos completos.** Alteração grande = arquivo inteiro reescrito, não trechos soltos.
15. **Terminal: Git Bash no Windows.** Comandos em sintaxe Git Bash (`/c/Users/...`).
16. **Respostas em português.**
17. **Rosto animado sem tranco (todo chatbot com personagem, de 03/12/2026 em diante).** Animação nunca trava, pisca vazio ou recomeça no meio:
    - **Dupla embreagem:** o próximo trecho de cada emoção já fica sorteado e **baixado na memória** antes de ser pedido; dois `<video>` (um na tela, um na reserva).
    - **Troca por esmaecimento rápido (~0,22 s):** o novo entra **por cima**; o velho fica inteiro embaixo até ser coberto (nunca aparece a foto no meio de uma troca).
    - **A troca começa antes do último quadro** (nada de imagem congelada no fim); nada de `loop` nativo: "repetir" é engatar outro trecho da mesma emoção.
    - **A IA pode mandar até 2 emoções em ordem** (`"expressao": ["rindo", "explicando"]`): a segunda engata na primeira.
    - **Balão fechado:** o aceno vem pré-carregado, não recomeça se o mouse passa no meio e some esmaecendo antes do fim.
    - **Tamanho:** em monitor grande só o **balão** cresce um pouco (até 1,12×); a **janela do chat fica sempre no tamanho normal** (ampliada fica desproporcional).
    - Detalhes, e o passo a passo para transformar vídeos novos em rostos: `docs/ROSTOS-ANIMADOS.md`. Teste: `tests/rosto-animado.test.js`.

---

## 3. Stack

| Camada | Tecnologia |
|---|---|
| Site (front) | A definir na Etapa 6. Hospedagem grátis na **Vercel** (só o site: telas, chat com o Dave, painel) |
| Motor (back) | Node.js 22 (ES Modules) + Fastify, porta 3000 |
| LLM | **LM Studio** local, API compatível com OpenAI. **Modelo: Gemma 4 26B-A4B QAT** com `LLM_REASONING_EFFORT=none` (benchmark de 01/12/2026: 8/8 acertos, 1,6 s por resposta). Alternativa paga: API do Claude (ver regra 2) |
| WhatsApp | **Somente a API oficial da Meta** (WhatsApp Business Platform / Cloud API), direto ou pela Evolution API **em modo Cloud API**. **Nunca** o modo Baileys / WhatsApp Web (decisão de 01/12/2026) |
| Persistência | JSON em disco (`data/db.json`), instância única, gravação atômica. Migrar para SQLite quando crescer |
| Agenda externa | Google Calendar (OAuth por cliente, opcional) |
| Testes | `node --test` (nativo, grátis), `npm test` |
| Produção 24/7 | PC do Erling ou Oracle Cloud Free (ARM, 24 GB). **A Vercel não roda o motor:** é serverless, com disco só leitura, sem Docker nem LLM |

### Hardware de desenvolvimento
RTX 3080 Ti (12 GB VRAM), Ryzen 7 7700, 31 GB RAM.
- Preferir modelos **MoE** (ex.: 26B-**A4B**: só 4B ativos por token).
- Carregar com **expert offload** ("Force Model Expert Weights onto CPU"): atenção e KV cache na GPU, especialistas na RAM.
- Ligar **Flash Attention** e **KV cache em Q8**.
- Contexto mínimo de **8192** (o prompt do bot é longo).

### Benchmark de 01/12/2026 (`scripts/benchmark-llm.js`, 8 cenários de alucinação)
| Modelo | Raciocínio | Acertos | Tempo/resposta |
|---|---|---|---|
| **Gemma 4 26B-A4B** | **desligado** | **8/8** | **1,6 s** |
| Gemma 4 26B-A4B | ligado | 4/8 (respostas vazias: o raciocínio gastava o limite) | 14,5 s |
| Nemotron 3.5 30B-A3B | desligado | 5/8 | 19,7 s |
| Nemotron 3.5 30B-A3B | ligado | 7/8 | 19,3 s |
| Gemma 4 31B (denso) | ligado | 8/8 | 96,7 s |

### Parâmetros do LLM
- Conversa: `temperature 0.3`, `max_tokens 600`, `top_p 0.9`
- Extração de dados: `temperature 0.1`, `max_tokens 500`
- Raciocínio interno: `LLM_REASONING_EFFORT=none` (atendimento não precisa; deixa ~7x mais rápido)

---

## 4. Arquitetura

```
SITE (Vercel) ──HTTPS──▶ MOTOR (servidor próprio)
                          │
WhatsApp ─▶ Evolution ─▶ webhook ─▶ roteia pela INSTÂNCIA (= negócio)
                          │
              CORE genérico (prompt-core.js)
                 + BUILDER (prompt-builder.js) ◀── config do negócio (JSON)
                          ▼
                     LLM local
                          ▼
              VALIDADOR anti-alucinação (confere contra a config)
                          ▼
              AGENDA (disponibilidade, sobreposição, sugestões)
                          ▼
                 resposta ─▶ WhatsApp do cliente final
```

### Regras de roteamento
- Cada negócio = uma instância da Evolution = um número.
- A mensagem é roteada pela **instância que recebeu**, nunca pelo telefone de quem enviou. *(Na v1 era pelo remetente, o que estava errado.)*
- Conversa = chave `clientId:telefone`. A mesma pessoa falando com dois negócios tem duas conversas.

### Estrutura atual
```
src/
├── server.js                 # API + webhooks (WhatsApp, pagamento, OAuth)
├── config/
│   ├── prompt-core.js        # regras universais (genéricas!)
│   ├── prompt-builder.js     # monta o prompt de cada negócio
│   ├── prompt-onboarding.js  # roteiro do Dave
│   ├── client-mapper.js      # número → negócio
│   └── clients/*.json        # configs de exemplo (reais ficam fora do Git)
├── controllers/
│   ├── message.js            # atendimento dos negócios
│   └── onboarding.js         # Dave: cria bots
└── services/
    ├── database.js           # getDatabase(): instância ÚNICA
    ├── llm.js
    ├── response-validator.js
    ├── whatsapp.js
    └── google-calendar.js
tests/                        # npm test
scripts/benchmark-llm.js      # teste anti-alucinação com a IA real
docs/visao-produto.md         # roteiros e anotações de produto
```

---

## 5. Anti-alucinação (duas camadas)

> Estado: as duas camadas estão prontas (Etapas 1 e 2). O anti-abuso (`abuse-guard.js`) roda antes da IA; o validador (`response-validator.js`), depois.

**1. Antes de responder (tempo real, em toda mensagem).** O validador confere a resposta da IA contra a config do negócio:
- todo `R$` citado precisa existir na lista de preços;
- todo serviço citado precisa existir;
- todo nome de profissional precisa existir;
- horário oferecido precisa estar dentro do expediente e dos dias de atendimento;
- desconto ou política só se estiver configurado;
- no máximo 1 pergunta por mensagem, sem vazar `<think>`.

Se falhar: a IA tenta de novo com o erro apontado. Se falhar de novo, vai uma resposta segura. Tudo é registrado em log para análise.

**2. Antes de agendar.** Serviço que não existe na config **nunca** vira agendamento. Horário ocupado **nunca** é confirmado: a mensagem do sistema substitui a da IA.

**Testes:**
- `npm test`: regras de código, sem IA (rápido, roda sempre).
- `node scripts/benchmark-llm.js`: cenários de alucinação com a IA real, para escolher o modelo e validar mudanças de prompt.

---

## 6. Schema do JSON de cliente

```json
{
  "id": "barbearia-do-ze",
  "active": true,
  "owner": { "name": "...", "email": "...", "phone": "..." },
  "trial": { "enabled": true },
  "business": {
    "name": "Barbearia do Zé", "type": "barbearia", "category": "beleza",
    "phone": "5511999998888", "address": "Rua X, 123", "description": "opcional"
  },
  "ai": { "name": "Bruno", "personality": "descontraído", "greeting": "...", "faq": [ { "pergunta": "...", "resposta": "..." } ] },
  "schedule": { "hours": { "start": "10:00", "end": "20:00" }, "days": [1,2,3,4,5,6], "interval": 30 },
  "services": [ { "id": "corte-masc", "name": "Corte masculino", "category": "Cabelo", "price": 40.0, "duration": 30, "emoji": "✂️" } ],
  "professionals": { "enabled": false, "list": [ { "name": "..." } ] },
  "upsell": { "enabled": false },
  "payments": { "methods": ["PIX", "Cartão"], "requiresAdvance": false },
  "features": { "reminder24h": true, "googleCalendar": false, "cancellationRules": null }
}
```
- `schedule.days`: 0 = domingo … 6 = sábado
- `duration` em minutos (usada na agenda para detectar sobreposição); `price` em reais

---

## 7. Dave, o meta-bot de onboarding

### Arquitetura (Etapa 3B)
- **O código decide o que perguntar; a IA entende as respostas e escreve as mensagens.** Ficha + planejador em `src/services/onboarding/sheet.js`; motor em `dave.js`; prompts em `src/config/prompt-onboarding.js`.
- Uma resposta pode preencher vários campos. Perguntas extras vêm do **perfil do ramo**.
- **Trava anti-looping:** a mesma pergunta 3 vezes → pula (se opcional) ou reformula com exemplo (se obrigatória).
- **Resumo montado pelo código** (zero invenção) → dono confirma → bot gerado → **teste interno automático** (`bot-qa.js`) → **test-drive** do dono → "aprovado" → ativo + trial.
- Simulação com donos fictícios interpretados pela IA: `node scripts/simular-onboarding.js`.

### Até onde o automático vai (e quando "pescar" o cliente para o Premium)
O Dave **nunca recua**. Se o negócio passa dos limites abaixo, ele explica o **plano Premium** (especialista dedicado, dados complexos, catálogo/FAQ sem limite, integrações, acompanhamento exclusivo), gera um **card de lead** para a equipe e **continua montando a versão automática** para o cliente já testar.
| Sinal | Limite do automático |
|---|---|
| Itens no catálogo | até 300 (planilha até 500 linhas) |
| Perguntas frequentes | até 40 |
| Profissionais | até 20 |
| Mensagens por dia | até 500 |
| Pedidos de integração (ERP, CRM, API, sistema próprio), filiais/unidades, franquia, vários números, e-commerce | qualquer menção |
Limites em `src/config/plans.js` (`AUTOMATION_LIMITS`). O plano (Bot/Bot + Agenda/Bot + Suíte/Bot + Suíte IA/Premium) é indicado pela tabela de complexidade (`recommendPlan`).

### Atendimento humano (cards)
- Se alguém pedir para falar com uma pessoa (nos bots dos clientes ou com o Dave), o sistema cria um **card estruturado**: quem é, telefone, em que ponto parou, dados coletados, resumo da conversa e últimas mensagens. O card é enviado por WhatsApp para quem vai continuar: o **dono do negócio** (nos bots) ou a **equipe do BotAí** (no Dave, `ADMIN_PHONE`).
- A pessoa recebe uma resposta **educada e imediata**. No bot do cliente, o bot fica **em silêncio por 2 horas** com ela, para o humano assumir sem o bot atravessar.
- Detecção em duas camadas: palavras (grátis, antes da IA) + marcador `[ATENDIMENTO_HUMANO]` da IA para pedidos indiretos/irritação.
- O Dave pergunta para qual WhatsApp mandar esses avisos.

### Comportamento

- Conversa **informal**, uma pergunta por vez, mensagens curtas.
- Pede respostas fiéis ("o bot vai trabalhar exatamente com o que você me contar").
- Coleta: o que o site já trouxe (empresa, dificuldades, WhatsApp) + nome e e-mail do dono, nome do bot, ramo, serviços/produtos com **preço e duração**, equipe, horários e dias, endereço, pagamentos e sinal, regras de atraso e cancelamento, tom de voz, FAQ.
- No fim: **mostra um resumo para o dono confirmar** antes de gerar. Depois valida o JSON, salva, inicia o trial e conduz a conexão do número.
- Usa as **dificuldades** informadas no site para personalizar o bot (ex.: "perco cliente porque demoro a responder" → bot focado em responder rápido e agendar).

---

## 8. WhatsApp: somente a API oficial

**Decisão do Erling (01/12/2026): só o caminho oficial.** Nada de Baileys / WhatsApp Web / APIs não oficiais, nem em teste com número de cliente.

**Por quê:** o caminho não oficial viola os termos do WhatsApp, pode banir o número do negócio do cliente sem aviso nem recurso, quebra quando o WhatsApp muda por dentro e torna campanhas inviáveis (disparo em massa é o que a Meta mais caça). Um cliente perdendo o número por causa do BotAí destruiria a reputação da T.I.Sunami.

**Como funciona o oficial (WhatsApp Business Platform / Cloud API):**
- O dono conecta o número pelo **cadastro oficial da Meta** (conta empresarial + verificação). O Dave guia passo a passo.
- **Custos da Meta no Brasil (2026, fontes secundárias, conferir na tabela oficial):**
  - responder quem escreveu primeiro (serviço): **1.000 grátis por número por mês**, depois R$ 0,035;
  - utilidade (lembrete, confirmação): R$ 0,035;
  - marketing (campanha que nós iniciamos): **R$ 0,32**;
  - quem chega por anúncio "clique para WhatsApp": janela de 7 dias grátis.
- **Regras:** opt-in obrigatório para marketing; fora da janela de 24h, só modelos de mensagem aprovados pela Meta; número novo começa com limite de 250 destinatários/dia em disparos e sobe com o tempo; todo pedido de "parar" é atendido.
- **Custos embutidos na mensalidade:** cada plano inclui uma franquia de mensagens (atendimento e marketing); o excedente é repassado de forma transparente. Valores da franquia: **a definir** em `docs/precificacao-e-protecao.md`.
- ⚠️ O número conectado passa a ser atendido pelo bot. Confirmar na Etapa 4 se o modo de **coexistência** (mesmo número no app do celular e na API) já vale no Brasil.
- Dev local: túnel grátis (Cloudflare Tunnel) para o webhook da Meta.

---

## 9. Comandos úteis

```bash
npm run dev                         # servidor (LM Studio ligado)
npm test                            # testes automáticos
npm run test:chat                   # conversar pelo terminal
node scripts/benchmark-llm.js       # anti-alucinação com IA real
```
- HTTP: `POST http://localhost:3000/api/message` com `{"phone":"11999999999","message":"Oi"}`
- Reset total: apagar `data/db.json`

---

## 10. Estado do projeto (01/12/2026)

Repositório: https://github.com/Erlingsjunior/Bot.AI

### ✅ Etapa 1, Fundação (concluída)
Banco único e gravação segura · conversas por negócio · agenda com sobreposição e sugestões no expediente · sem agendamento duplicado · serviço inventado não vira agendamento · 20 testes · README e LICENSE.

### ✅ Etapa 2, Core genérico + anti-alucinação + anti-abuso (concluída)
Core sem nenhum termo de ramo (com teste) · data de hoje e dias fechados no prompt · texto do dono tratado como dado · validador em tempo real com nova tentativa · escopo travado com marcador `[FORA_DO_ESCOPO]` · filtro antes da IA, strikes, cota por pessoa/plano, consumo de tokens · histórico limitado · `pizzaria-roma.json` virou pizzaria de verdade · 49 testes · benchmark 14/14 (duas rodadas) com Gemma 4 26B-A4B.

### 🔄 Etapa 3, Dave inteligente (em andamento)
**3A concluída:** perfis de ramo em `src/config/branch-profiles/*.json` (beleza, alimentação, saúde, comércio, genérico) com perguntas extras e modelos de planilha · leitor/revisor de planilha (`catalog.js`) com relatório linha a linha · modelos em `modelos/*.csv` (`node scripts/gerar-modelos.js`) · produtos no atendimento com preços protegidos pelo validador · catálogo grande: só itens relevantes no prompt · 65 testes · benchmark 16/16.
**3B concluída:** ficha + planejador, extração e fala separadas, trava anti-looping, planilha pelo site, resumo pelo código, teste interno automático, test-drive, ativação com trial, cards de atendimento humano, lead Premium, plano indicado por complexidade/volume, pagamento simulado, rotas do site (`/api/onboarding/*`, `/api/modelos/*`). 90 testes.

### Próximas etapas
3. **Dave completo:** horários e durações reais, resumo para confirmação, validação do JSON, não gerar duas vezes, usar as "dificuldades".
4. **WhatsApp real, só oficial:** Cloud API da Meta, cadastro do número guiado pelo Dave, roteamento pelo número que recebeu, webhook oficial, modelos de mensagem aprovados, franquia de mensagens no plano.
5. **Cobrança:** avisos antes do fim do trial, planos por complexidade e cotas de mensagens, link de pagamento, webhook de pagamento com assinatura, pausa e reativação automáticas, edição do bot pelo dono, lembretes de 24h.
6. **Site + no ar 24/7:** site (formulário + chat com o Dave + conexão do número + painel), motor em servidor grátis.

---

## 11. Lições aprendidas
- **Contaminação entre conversas tinha 4 causas de código**, não só do modelo: conversas guardadas só pelo telefone, 3 bancos se sobrescrevendo, troca de cliente compartilhada entre requisições e exemplo de barbearia dentro do core. As 3 primeiras foram corrigidas na Etapa 1.
- Llama 3.1 8B vazava serviços entre negócios; o Qwen 2.5 14B melhorou. Hoje a escolha é feita por benchmark.
- Mesmo com bom modelo, manter o validador: é código, não confiança.
- Temperatura baixa (0.3 conversa, 0.1 extração) deixa o bot mais obediente.
- Testes com IA simulada pegam bugs de lógica em segundos. Testes com a IA real medem alucinação. Os dois são necessários.

---

## 12. Visão: o Dave como central de serviços da T.I.Sunami

**Ideia do Erling (01/12/2026):** o Dave deixa de ser só o criador de chatbots e vira o **concierge de todos os produtos de IA da T.I.Sunami**. O dono conversa com ele e pede o que precisa:
- "Dave, cria um assistente de WhatsApp para minha clínica." → produto **BotAí** (já existe).
- "Dave, me ajuda a criar um e-mail marketing e enviar para toda a minha lista (25, 30, 100 mil contatos)." → produto **E-mail em massa** (a construir).
- Próximos: reativação de clientes (WhatsApp oficial + e-mail), avaliações do Google, relatório de insights, orçamentos (ver `reports/`, pesquisa de mercado de 01/12/2026, fora do Git).

**Arquitetura:** o Dave é a **camada de conversa**; cada produto é um **motor** com a mesma receita que já funciona no onboarding:
1. o Dave entende o pedido e escolhe o motor;
2. o motor tem sua **ficha** (o que precisa saber) e **planejador** (o código decide o que perguntar; a IA entende e escreve);
3. validação no código (nada de inventar);
4. **resumo + confirmação explícita** do dono antes de qualquer ação irreversível (ex.: "enviar para 32.418 contatos?");
5. o motor executa, mede e reporta.

### Produto: e-mail marketing em massa (desenho inicial)
- **Entrada:** o dono conversa sobre o assunto e o Dave escreve o e-mail (com a voz da marca), ou o dono envia o HTML pronto.
- **Lista:** planilha CSV (mesmo leitor/revisor do catálogo): remove duplicados e inválidos, pergunta a **origem da lista** (lista comprada é proibida pela LGPD e destrói a entregabilidade).
- **Envio:** Amazon SES (~US$ 0,10 por mil e-mails; 100 mil ≈ US$ 10) com gerenciamento próprio ou Listmonk (open source).
- **Obrigatório:** domínio do cliente autenticado (SPF, DKIM, DMARC, que o Dave guia), link de descadastro em um clique, lista de supressão (descadastros, bounces, reclamações), **aquecimento**: domínio novo não envia 100 mil no primeiro dia; o volume sobe em dias.
- **Antes de enviar:** e-mail de teste para o dono + resumo (assunto, nº de contatos válidos, horário) + confirmação explícita.
- **Depois:** relatório de entregas, aberturas, cliques, descadastros e reclamações.
