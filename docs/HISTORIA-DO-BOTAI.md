<div align="center">

# 🌊 A história do BotAí

### De um chatbot de agendamento a uma plataforma de agentes de chat que cabe em qualquer site

*Documento vivo · última atualização: 02/12/2026*

</div>

---

> **Em uma frase:** o BotAí começou como um robô que marcava horário no WhatsApp, virou **o primeiro chatbot criador de chatbots** e hoje é um **motor de agentes de chat** que entra em qualquer site com uma linha de código. Isso inclui o agente que vai ajudar as empresas a tirar proveito de verdade do Microsoft 365.

---

## 📑 Sumário

1. [Os três saltos](#-os-três-saltos)
2. [Linha do tempo](#-linha-do-tempo)
3. [Os personagens](#-os-personagens)
4. [Como o motor funciona hoje](#-como-o-motor-funciona-hoje)
5. [As ideias que são nossas](#-as-ideias-que-são-nossas)
6. [Números medidos](#-números-medidos)
7. [Ferramentas que usamos](#-ferramentas-que-usamos)
8. [Comandos do dia a dia](#-comandos-do-dia-a-dia)
9. [O que ainda falta](#-o-que-ainda-falta)
10. [Regras que não mudam](#-regras-que-não-mudam)

---

## 🚀 Os três saltos

```mermaid
flowchart LR
    A["🤖 <b>Salto 1</b><br/>Chatbot de agendamento<br/><i>nov/2025</i>"] --> B["🧠 <b>Salto 2</b><br/>Chatbot que cria chatbots<br/><i>dez/2026</i>"]
    B --> C["🧩 <b>Salto 3</b><br/>Agentes de chat em qualquer site<br/><i>dez/2026</i>"]
    C --> D["🏢 <b>Próximo</b><br/>Especialista Microsoft 365<br/><i>com a Acronsoft</i>"]
```

| | O que era | O que mudou |
|---|---|---|
| **1. Chatbot** | Um assistente de WhatsApp para barbearias e salões: responder dúvidas, dar preços e marcar horário. | Provou que a IA local conseguia atender, mas cada negócio novo pedia código novo, e a IA às vezes inventava preço. |
| **2. Criador de chatbots** | O **Dave** conversa com o dono do negócio como uma pessoa e, no fim, **gera o bot pronto**: nome, serviços, preços, equipe, horários, tom de voz e FAQ. | Negócio novo passou a ser **configuração, não código**. Qualquer ramo funciona sem mexer no motor. |
| **3. Agentes em qualquer site** | O mesmo motor ganhou um **canal web**: uma página de chat em iframe e um **widget de uma linha** que qualquer site cola e ganha um atendente. | O WhatsApp deixou de ser obrigatório. Um bot pode viver no site do cliente, numa página "Fale conosco" ou dentro de um portal. |
| **Próximo: M365** | Um agente especialista em **Microsoft 365 e Copilot**, oferecido pela Acronsoft aos clientes dela. | A mesma base (conhecimento + busca por significado + banco de avaliação) treinada no universo Microsoft. |

---

## 🗓️ Linha do tempo

### Nov/2025 · A primeira versão
- Assistente de WhatsApp com LLM local, pensado para agendamento.
- O **Dave** nasce como um "meta-bot" que entrevista o dono e gera um JSON de configuração.
- Funcionava em modo de simulação, com um onboarding real de teste.

### 01/12/2026 · O resgate
O projeto estava parado desde maio. Foi retomado com uma meta clara: **um bot que atende e constrói bots sozinho**.

O diagnóstico encontrou os bloqueios:
- três cópias do banco de dados sobrescrevendo umas às outras;
- agenda marcando dois clientes no mesmo horário;
- conversas de negócios diferentes misturadas;
- o projeto nem estava no Git.

### Etapa 1 · Fundação
- Banco único com gravação atômica, que não apaga um arquivo corrompido.
- Agenda sem conflito, com a duração real de cada serviço e sugestões só dentro do expediente.
- Conversas separadas por negócio (`negócio:telefone`).
- **20 testes automáticos** rodando sem LM Studio e sem WhatsApp.

### Regras v2 e escolha do modelo
- Documento de regras do projeto reescrito: produto como site, preço por complexidade, escopo travado, LGPD e testes obrigatórios.
- **Benchmark anti-alucinação** com cenários reais. O **Gemma 4 26B-A4B**, com o raciocínio desligado, venceu: 8/8 acertos em 1,6 s.

### Etapa 2 · Core genérico e validador
- O "cérebro" foi reescrito **sem nenhuma palavra de ramo**: nada de "corte", "consulta" ou "pizza" no código, nem em exemplos.
- **Validador em tempo real**: preços, descontos, horários e profissionais são conferidos contra a configuração antes de a resposta sair. Se algo foi inventado, a IA tenta de novo. Se errar de novo, sai uma resposta segura.
- **Anti-abuso**: filtro antes da IA, strikes por telefone, cota por pessoa e por plano, e consumo de tokens por negócio.

### Etapa 3A · Ramos e planilhas
- **Perfis de ramo** em JSON (beleza, alimentação, saúde, comércio, genérico). Um ramo novo é só um arquivo novo.
- **Catálogo por planilha**: o dono baixa um modelo CSV, preenche e envia. O sistema revisa linha por linha (vazio, duplicado, preço fora da curva, acento quebrado) e aponta o que corrigir.

### Etapa 3B · O Dave inteligente
- **Ficha + planejador**: o código decide o que perguntar, e a IA entende a resposta e escreve a mensagem.
- **Teste interno automático** do bot criado antes de mostrá-lo ao dono.
- **Test-drive do dono**: ele conversa com o próprio bot como se fosse cliente.
- **Cards de atendimento humano**: quando um cliente pede uma pessoa, o dono recebe um resumo pronto e o bot fica em silêncio por 2 horas.
- **Lead Premium**: quando o pedido passa do automático, o Dave oferece o plano maior e continua montando.

### Canal web e a Marina
- O motor passou a aceitar **outros canais além do WhatsApp**: o chat web recebe a resposta e devolve pelo HTTP.
- Nasce a atendente do site da T.I.Sunami, primeiro chamada "Maré" e depois **Marina**.
- Decisão firme: **WhatsApp só pela API oficial da Meta**, nunca por gambiarra de WhatsApp Web.
- O Dave vira a **central de serviços** de todos os produtos de IA da T.I.Sunami.

### 02/12/2026 · A Marina reconstruída
- **Fim das listas de palavras (regex)** para entender mensagens. Era "chatbot de três anos atrás" e falhava com mensagens reais como "ehatsapp" ou "atendente virtual no meu zap".
- **A IA decide a ação** e devolve um JSON. **O código confere** se a ação é válida.
- **Busca por significado** com embeddings locais. Se demorar mais de 1,5 s, cai para a busca por palavras sem atrasar a resposta.
- **Banco de avaliação** com 38 conversas reais e bagunçadas. A nota subiu de 31/36 para **36/38**.
- **Fila justa**: 20 pessoas ao mesmo tempo e 0 falhas.

### 02/12/2026 · Motor em cadeia, widget e produção
- **API do Claude** como reserva final. O motor tenta, na ordem configurada, o modelo local, a NVIDIA e o Claude.
- **Corte de 2 segundos**: se o modelo local não começar a responder em 2 s, o motor passa para o próximo.
- **Widget de uma linha** e **chat em iframe**: qualquer site ganha um atendente.
- O chat da Marina entrou **no ar no tisunami.com**.
- **Monitor ao vivo** (`npm run monitor`): perguntas e respostas em tempo real, com uma cor por visitante.
- Correções achadas em teste real:
  - o Dave entrava em looping infinito quando o dono não tinha WhatsApp para avisos;
  - o corte do modelo local devolvia uma resposta vazia em vez de passar para o próximo motor.
- **119 testes passando.**

---

## 🎭 Os personagens

O mesmo motor dá vida a várias personalidades. A diferença está **só na configuração**.

| | Quem é | Onde atende | O que faz |
|---|---|---|---|
| 🛠️ **Dave** | O arquiteto de bots e a central de serviços da T.I.Sunami | Site do BotAí | Entrevista o dono do negócio e monta o bot dele. No futuro, também orienta sobre todos os produtos da casa. |
| 🌊 **Marina** | A atendente do site da T.I.Sunami | tisunami.com (widget) | Explica o que a T.I.Sunami faz, leva quem quer chatbot até o Dave e marca conversa de diagnóstico. |
| ✂️ **Os bots criados** | Ex.: "Bruno", da barbearia do Zé | WhatsApp ou site do cliente | Atendem os clientes do negócio: preços, dúvidas, produtos e agendamento. |
| 🏢 **Agente M365** *(próximo)* | Especialista em Microsoft 365 e Copilot | Site e portais da Acronsoft | Tira dúvidas de usuários e de TI, mostra novidades e ajuda cada empresa a montar a **própria governança de IA** com as ferramentas Microsoft. |

---

## ⚙️ Como o motor funciona hoje

```mermaid
flowchart TB
    subgraph Canais
        W["💬 WhatsApp<br/>(API oficial)"]
        S["🌐 Widget no site<br/>&lt;script&gt; de uma linha"]
        I["🪟 iframe<br/>página Fale conosco"]
    end

    W --> M
    S --> M
    I --> M

    M["🧠 Motor BotAí<br/>Node.js + Fastify"] --> G["🛡️ Anti-abuso<br/>filtro, strikes, cotas"]
    G --> P["📋 Montador de prompt<br/>core genérico + config do negócio"]
    P --> B["🔎 Busca por significado<br/>conhecimento e FAQ relevantes"]
    B --> Q["⏳ Fila justa"]
    Q --> C{"Cadeia de motores<br/>LLM_ORDER"}

    C -->|1| L["🖥️ Local<br/>Gemma no LM Studio<br/>corte de 2 s"]
    C -->|2| N["☁️ NVIDIA<br/>Kimi"]
    C -->|3| A["✨ Claude<br/>Haiku 5.5"]

    L --> D
    N --> D
    A --> D

    D["⚖️ Decisão em JSON<br/>responder · encaminhar · chamar humano · fora do escopo"] --> V["✅ Validador<br/>preço, horário, profissional existem?"]
    V -->|ok| R["Resposta ao cliente"]
    V -->|inventou| P
```

**Como o site fala com o motor:**

```mermaid
sequenceDiagram
    participant Site as Site do cliente
    participant W as widget.js
    participant F as iframe /chat/:bot
    participant M as Motor
    Site->>W: carrega 1 linha de script
    W->>W: desenha o botão flutuante
    Note over W: o iframe só carrega no 1º clique
    W->>F: abre o chat
    F->>M: POST /api/web-chat {bot, sessão, texto}
    M-->>F: {respostas, ações, humano assumiu?}
    F-->>W: "botai:fechar" (botão X)
```

---

## 💡 As ideias que são nossas

Essas são as decisões de arquitetura e de produto que nasceram aqui e fazem o BotAí ser diferente.

### 1. Negócio novo é configuração, não código
O core não sabe se está atendendo uma barbearia ou uma clínica. Tudo que é do negócio vem do JSON de configuração. **Nenhum cliente novo exige mudança no motor.**

### 2. A IA entende, o código garante
A IA é ótima para entender português bagunçado e péssima para garantir regra. Então:
- a **IA** lê a mensagem e decide a ação (em JSON);
- o **código** confere se a ação existe, se o preço é real, se o horário está livre e se o link está certo.

### 3. Zero alucinação por validação, não por súplica
Não basta pedir no prompt "não invente". O **validador** compara cada preço, desconto, horário e profissional com a configuração. Inventou, volta. Errou de novo, sai uma resposta segura.

### 4. O código pergunta, a IA conversa
No Dave, a **ficha + planejador** decide qual é a próxima pergunta necessária. A IA só entende a resposta e escreve a próxima fala de um jeito humano. Assim a entrevista nunca se perde e nunca pergunta duas vezes.

### 5. Toda falha vira um caso, nunca uma regra
Quando uma conversa dá errado, ela entra no **banco de avaliação** como caso novo, com o que a resposta deve e não pode conter. A previsibilidade vem de uma **nota medida**, não de remendos no prompt.

### 6. Cadeia de motores com corte rápido
O cliente nunca espera um motor travado. Cada motor tem prazo. Se o local não começar em 2 segundos, o próximo assume. A ordem é configurável (`LLM_ORDER`): local primeiro para economizar, ou Claude primeiro para velocidade.

### 7. Modelo caro só na hora certa
A entrevista roda num modelo barato. Quando a ficha está completa e o cliente aceita, **uma única chamada** a um modelo mais forte monta o bot. O bot pronto atende no modelo barato.

### 8. Um atendente em qualquer site com uma linha
```html
<script src="https://MOTOR/widget.js" data-bot="ID-DO-BOT" async></script>
```
O chat fica isolado num iframe: não quebra o site do cliente, não pesa até o primeiro clique e funciona em tela cheia no celular.

### 9. Escopo travado
O bot de um negócio só faz o trabalho daquele negócio. Ninguém usa o atendente de uma barbearia como ChatGPT de graça. Proteção em camadas: filtro, escopo, strikes, cotas e teto de gasto.

### 10. Quem paga a IA
- **Produto nosso** (BotAí, chatbots de site e WhatsApp, e-mail marketing, Dave): roda na nossa estrutura, com a nossa API. **Os tokens estão incluídos no plano.**
- **Produto na casa do cliente** (ex.: agente interno no Teams via Copilot Studio): o consumo é da conta do cliente. **Nós cobramos pela expertise**: criação, regras, base de conhecimento, avaliação e acompanhamento.

### 11. Governança de IA que a empresa constrói
Não entregamos uma governança pronta e igual para todos. O agente **guia cada empresa a montar a própria governança** com as ferramentas que ela já tem no Microsoft 365, passo a passo, de acordo com como ela usa a IA.

### 12. O Dave como central
O Dave sabe tudo sobre todos os produtos da casa: Microsoft 365, criação de chatbots, e-mail marketing e inteligência de treinamento (perceber quem precisa de treinamento e sobre o quê). Ações com efeito externo, como disparar e-mails ou avisar a equipe, **só com confirmação explícita, garantida pelo código**.

---

## 📊 Números medidos

| O quê | Resultado |
|---|---|
| Testes automáticos | **119 passando** |
| Banco de avaliação da Marina | **36/38** conversas reais (antes: 31/36) |
| Benchmark anti-alucinação | **17/17** cenários |
| Simulação do Dave | barbearia 12/12, pizzaria 7/7, psicóloga 9/9 |
| Carga | 20 pessoas simultâneas, **0 falhas** |
| Claude Haiku 5.5, por chamada | mediana **0,74 s**, p90 0,96 s |
| Custo de uma criação completa de bot pelo Dave | **≈ US$ 0,009** (menos de 1 centavo de dólar) |
| Gemma local, prompt curto | 1,6 s por resposta |
| Gemma local, prompt da Marina (~6 mil tokens) | passa de 2 s só para começar: a placa de 12 GB não comporta o modelo inteiro |

---

## 🧰 Ferramentas que usamos

| Para quê | Ferramenta |
|---|---|
| Motor | **Node.js 22** (ES Modules) + **Fastify** |
| IA local | **LM Studio** com **Gemma 4 26B-A4B QAT** (raciocínio desligado) |
| Busca por significado | **nomic-embed-text v1.5** no LM Studio |
| IA de reserva | **NVIDIA** (Kimi, API compatível com OpenAI) |
| IA principal na nuvem | **API do Claude**: **Haiku 5.5**, SDK oficial `@anthropic-ai/sdk`, com cache do prompt fixo |
| Túnel do PC para a internet | **Cloudflare Tunnel** (`cloudflared`) |
| Site | **Vercel** (o site da T.I.Sunami lê o endereço do motor em `VITE_BOTAI_API_URL`) |
| WhatsApp | **API oficial da Meta** (WhatsApp Business Platform) |
| Agenda | **Google Calendar** (opcional, por cliente) |
| Testes | `node --test` nativo |
| Terminal | **Git Bash** e **Windows Terminal** (tela dividida) |
| Código | **GitHub** + **Claude Code** como parceiro de desenvolvimento |

---

## ⌨️ Comandos do dia a dia

> Sintaxe do **Git Bash**. Cada item precisa do seu próprio terminal aberto.

**1. LM Studio.** Abra o programa, carregue o Gemma e o `nomic-embed-text` e ligue o servidor (porta 1234). É opcional se o Claude estiver na frente da fila.

**2. Motor.**
```bash
cd /c/Users/Ling/Projetos/BotAi && npm start
```

**3. Túnel** (gera o endereço público `https://….trycloudflare.com`):
```bash
/c/Users/Ling/tools/cloudflared/cloudflared.exe tunnel --no-autoupdate --url http://localhost:3001
```
> ⚠️ O endereço muda toda vez que o túnel reinicia. Aí é preciso atualizar `VITE_BOTAI_API_URL` na Vercel e republicar o site.

**4. Monitor ao vivo** (perguntas e respostas, uma cor por visitante):
```bash
cd /c/Users/Ling/Projetos/BotAi && npm run monitor
```

**Motor e monitor lado a lado** no Windows Terminal: abra com o comando abaixo e rode `npm start` à esquerda e `npm run monitor` à direita.
```bash
wt.exe -d 'C:\Users\Ling\Projetos\BotAi' \; split-pane -V -d 'C:\Users\Ling\Projetos\BotAi'
```

**Qualidade e testes:**
```bash
npm test                                         # testes automáticos
node scripts/avaliar.js marina                   # banco de avaliação com a IA real
node scripts/simular-onboarding.js barbearia     # dono fictício criando um bot com o Dave
node scripts/teste-carga.js 20 3 tisunami        # 20 pessoas, 3 mensagens cada
node scripts/benchmark-llm.js                    # cenários de alucinação
node scripts/gerar-modelos.js                    # planilhas-modelo por ramo
```

**Ver o widget funcionando:** com o motor ligado, abra `http://localhost:3001/demo`.

**Configurações principais do `.env`** (os valores ficam só na máquina, nunca no Git):

| Variável | Para quê |
|---|---|
| `LLM_ORDER` | Ordem dos motores, ex.: `claude,nvidia,local` |
| `LLM_LOCAL_FIRST_TOKEN_MS` | Prazo para o local começar a responder (2000) |
| `LLM_LOCAL_TIMEOUT_MS` | Prazo total do local (20000) |
| `LLM_FALLBACK_*` | Motor de reserva compatível com OpenAI (NVIDIA) |
| `ANTHROPIC_API_KEY` / `CLAUDE_MODEL` | Chave e modelo do Claude |
| `CORS_ORIGENS` | Sites que podem chamar o motor |
| `WIDGET_DEMO` | `off` desliga a página `/demo` |

---

## 🧭 O que ainda falta

### Infraestrutura
- [ ] **Endereço fixo** (`botai.tisunami.com`), para não atualizar a Vercel a cada túnel. Os caminhos são passar o DNS para a Cloudflare ou hospedar o motor na nuvem.
- [ ] **Troca automática por horário**: depois das 22h só API, e a partir das 9h o local de volta.
- [ ] **Banco de verdade** (Postgres) no lugar do `data/db.json` quando o volume crescer.
- [ ] Consertar a reserva da NVIDIA, que está respondendo com erro 400.
- [ ] Separar os modelos de ramo (barbearia, dentista…) dos bots reais em `src/config/clients`.

### Conhecimento (o próximo grande passo)
- [ ] **Catálogo da Marina**: tudo o que a T.I.Sunami faz, preços, dúvidas frequentes e para onde levar cada visitante.
- [ ] **Catálogo do Dave**: cada tipo de bot que ele sabe criar, por ramo, com o que faz e o que não faz.
- [ ] **Catálogo Microsoft 365**: licenças, apps (Teams, SharePoint, Copilot, Copilot Studio, Purview, Intune, Entra…), novidades e dúvidas de usuários e de TI, tirados das fontes oficiais, com atualização mensal.
- [ ] Banco de avaliação próprio para o agente M365.

### Produto
- [ ] O Dave entregar o código do widget pronto no fim da criação.
- [ ] Ajustes de texto do Dave: não colar pedaço da próxima pergunta no "anotado" e aceitar e-mail quando o dono não tem WhatsApp.
- [ ] Piloto de um agente no Teams (Copilot Studio) no ambiente da Acronsoft.
- [ ] Motor de e-mail marketing (rascunho pausado).
- [ ] Pagamento por PIX com confirmação automática.

---

## 🧱 Regras que não mudam

1. **Core genérico**: nenhuma palavra de ramo no motor.
2. **Isolamento total**: um bot nunca vê nem mistura dados de outro negócio.
3. **Zero alucinação**, garantida pelo código.
4. **Escopo travado e gasto com teto.**
5. **WhatsApp só pela API oficial.**
6. **Chaves e dados pessoais nunca vão para o Git.**
7. **Toda mudança vem com teste**, e `npm test` passa antes de cada commit.
8. **Ações com efeito externo** (enviar, publicar, disparar) **só com confirmação explícita.**

As regras completas estão em [`BOTAI_REGRAS_DO_PROJETO.md`](../BOTAI_REGRAS_DO_PROJETO.md).

---

<div align="center">

**BotAí** · uma criação da **T.I.Sunami** 🌊

*"Ele entende o que você precisa e cria o assistente certo para isso."*

</div>
