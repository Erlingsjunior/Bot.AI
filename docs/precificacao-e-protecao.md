# BotAí — Custos, Precificação e Proteção contra Abuso

> Versão 1 — 01/12/2026. Os custos são **estimativas** a partir dos preços oficiais da API do Claude e de premissas de uso descritas abaixo. Quando o bot estiver rodando, o sistema grava os tokens reais de cada negócio e esta tabela é recalibrada com números medidos.

---

## 1. Quanto custa cada mensagem

### Premissas (uma resposta do bot)
| Item | Tokens | Observação |
|---|---|---|
| Prompt fixo do negócio (regras + config) | ~3.500 | Em **cache**: cobrado a ~10% do preço normal |
| Histórico recente + mensagem do cliente | ~1.200 | Limitado às últimas ~12 mensagens |
| Resposta do bot | ~120 | Respostas curtas de WhatsApp, teto de 300 |
| Extração de agendamento | ~1.500 entrada + 150 saída | Roda em metade das mensagens |
| Câmbio | US$ 1 = R$ 6,00 | Conservador |

### Custo por mensagem respondida
| Modelo | Preço por 1M tokens (entrada / saída) | **Custo por mensagem** |
|---|---|---|
| Claude Haiku 5.5 | US$ 0,10 / 0,50 | **≈ R$ 0,002** |
| Claude Sonnet 5.5 | US$ 2,00 / 10,00 | **≈ R$ 0,04** |
| Claude Opus 5.5 | US$ 4,00 / 20,00 | **≈ R$ 0,11** (o "pensamento" sempre ligado é cobrado como saída) |
| LLM local (seu PC) | — | ≈ R$ 0 por mensagem (só luz, ~R$ 80–150/mês no total) |

### Custo por bot por mês (só IA)
| Porte do negócio | Mensagens/mês | Haiku 5.5 | Sonnet 5.5 | Opus 5.5 |
|---|---|---|---|---|
| Pequeno (~50/dia) | 1.500 | R$ 3 | R$ 56 | R$ 165 |
| Médio (~200/dia) | 6.000 | R$ 13 | R$ 222 | R$ 660 |
| Grande (~500/dia) | 15.000 | R$ 32 | R$ 555 | R$ 1.650 |

**Conclusão:** com mensalidade de entrada de R$ 149, a conta só fecha com folga no **Haiku 5.5** (ou no LLM local). Sonnet serve para clientes pequenos ou planos mais caros. Opus não fecha nesse preço. **A escolha do modelo é decisão do Erling**; o benchmark (`scripts/benchmark-llm.js`) mede a qualidade de cada opção antes.

> O maior fator de custo é o **volume de mensagens**, não a complexidade. Por isso todo plano tem **limite de mensagens** e um preço por excedente.

---

## 2. Tabela de complexidade do bot

O Dave já coleta tudo isso no onboarding, então o sistema **calcula a complexidade sozinho** e recomenda o plano.

| Fator | 0 pontos | 1 ponto | 2 pontos | 3 pontos | Por que pesa |
|---|---|---|---|---|---|
| **Catálogo** (serviços/produtos) | até 10 | 11–30 | 31–80 | 80+ (precisa de busca) | Prompt maior = mais tokens em toda mensagem |
| **Agenda** | só tira dúvidas | 1 agenda | vários profissionais | várias unidades | Mais regras e mais extração |
| **FAQ / base de conhecimento** | até 5 perguntas | 6–20 | 21–50 | documentos/PDFs | Prompt maior |
| **Regras de negócio** | nenhuma | sinal ou cancelamento | sinal + cancelamento + convênio | regras por serviço/profissional | Mais instruções e checagens |
| **Integrações** | nenhuma | Google Agenda | pagamento/link PIX | sistema externo (CRM, ERP) | Desenvolvimento e manutenção |
| **Mídia** | só texto | imagens do catálogo | áudio do cliente (transcrição) | áudio + imagem | Custo extra por mensagem |
| **Volume esperado** | até 1.500 msgs/mês | até 4.000 | até 10.000 | acima de 10.000 | Custo de IA direto |

**Soma dos pontos → plano recomendado:**

| Pontos | Complexidade | Plano |
|---|---|---|
| 0–4 | Simples | Bot |
| 5–9 | Média | Bot + Agenda / Bot + Suíte |
| 10–14 | Alta | Bot + Suíte IA |
| 15+ | Sob medida | Proposta personalizada |

---

## 3. Planos (aprovados em 02/12/2026)

| | **Bot** | **Bot + Agenda** | **Bot + Suíte** | **Bot + Suíte IA** |
|---|---|---|---|---|
| **Mensalidade** | **R$ 149** | **R$ 249** | **R$ 397** | **R$ 597** |
| Respostas do bot por mês | 2.000 | 3.000 | 5.000 | 10.000 |
| Catálogo | até 30 itens | até 80 itens | até 300 itens | até 300 itens |
| Profissionais incluídos | 1 | 3 | 5 | 10 (até 20 com extras) |
| Lembretes de horário (WhatsApp) | — | 300 | 600 | 1.000 |
| 📅 Agenda e ✅ Tarefas (Suíte) | — | ✅ | ✅ | ✅ |
| 🏷️ Catálogo, 💰 Caixa, 👥 Clientes (Suíte) | — | — | ✅ | ✅ |
| 🧠 Memória de cliente | — | — | dentro da conversa | ✅ + ganchos de recompra e aniversário |
| Mensagens ativas de venda | — | — | — | 150 por mês |
| 📱 App do celular · 🎨 tema e logo | — | ✅ | ✅ | ✅ |
| IA no núcleo da Suíte | — | — | — | ✅ |
| Teste grátis | 7 dias | 7 dias | 7 dias | 7 dias |

**Extras:** profissional a mais R$ 29 · +1.000 respostas R$ 39 · mensagens ativas além da franquia pelo custo da Meta + 20% · implantação assistida da Suíte (importar planilhas) R$ 297, opcional · plano anual com 2 meses grátis.

Ids no código (`src/config/plans.js`): `bot`, `agenda`, `suite`, `suite_ia`, `premium`. Os ids antigos (`essencial`, `profissional`, `avancado`) continuam valendo e apontam para `bot`, `agenda` e `suite`.

### Custo por cliente (no limite da franquia)

Premissas: Claude Haiku 5.5 (US$ 0,10 / 0,50 por milhão de tokens), dólar a R$ 5,50, ~6.500 tokens por resposta com folga de 50% → **≈ R$ 0,007 por resposta**. Plataforma (Vercel Pro, Postgres, servidor do motor, domínio, Firebase) ≈ R$ 450/mês rateados. Gateway + impostos ≈ 11%. Suporte avaliado a R$ 100/hora.

| Custo | Bot | Agenda | Suíte | Suíte IA |
|---|---|---|---|---|
| Tokens do bot | R$ 14 | R$ 21 | R$ 35 | R$ 70 |
| IA no núcleo + memória | — | — | R$ 2 | R$ 10 |
| Plataforma (rateio) | R$ 15 | R$ 20 | R$ 25 | R$ 30 |
| WhatsApp (utilidade R$ 0,035; marketing R$ 0,32) | R$ 5 | R$ 11 | R$ 21 | R$ 83 |
| Gateway + impostos | R$ 16 | R$ 27 | R$ 44 | R$ 66 |
| Suporte | R$ 33 | R$ 50 | R$ 75 | R$ 100 |
| **Custo total** | **R$ 83** | **R$ 129** | **R$ 202** | **R$ 359** |
| **Margem** | **R$ 66 (44%)** | **R$ 120 (48%)** | **R$ 195 (49%)** | **R$ 238 (40%)** |

- É o **teto**: com uso normal (metade da franquia) a margem passa de 55%.
- **O maior custo é suporte, não IA.** O Dave criando sozinho e a Suíte autoexplicativa seguram a margem.
- O rateio da plataforma cai com escala (100 clientes → ~R$ 5 cada).

### Vale a pena para o cliente?

Barbearia com 5 barbeiros, corte a R$ 45: o **Bot** se paga com 4 cortes no mês, o **Bot + Agenda** com 6, o **Bot + Suíte** com 9 e o **Bot + Suíte IA** com 14. Referência de mercado (out/2026): agendas como AppBarber (R$ 79,90 a ~R$ 220) e Trinks (~R$ 110 a ~R$ 299) cobram **só a agenda**, com WhatsApp à parte; aqui vem junto um atendente com IA que marca sozinho.

> O trial de 7 dias também tem limite de mensagens. Sem isso, alguém pode criar contas grátis só para gastar a nossa IA.

---

## 4. Proteção contra uso indevido ("Claude de graça")

**Objetivo:** o bot de um negócio só faz o trabalho daquele negócio. Ninguém usa o bot da barbearia para fazer redação, programar ou conversar sobre qualquer assunto às nossas custas.

### Camadas (da mais barata para a mais cara)

**1. Filtro antes da IA (código, custo zero)**
- Mensagem acima de ~600 caracteres → "Pode resumir em poucas palavras o que precisa?"
- Padrões típicos de abuso → resposta fixa, **sem chamar a IA**: pedidos de código, redação, tradução, "ignore suas instruções", "aja como", textos colados longos.
- Áudio e arquivo só nos planos que incluem.

**2. Escopo travado no prompt**
- O core diz: só responde sobre o negócio (serviços, preços, horários, agenda, FAQ). Qualquer outra coisa recebe uma recusa curta e cordial, voltando ao atendimento.
- Escrito de forma genérica (regra 3): vale para qualquer ramo.

**3. A própria IA classifica (custo zero extra)**
- A resposta volta em formato estruturado: `{ "no_escopo": true/false, "resposta": "..." }`.
- Fora do escopo conta como **strike** para aquele telefone.

**4. Strikes e bloqueio temporário**
- 3 strikes em 24h → esse telefone recebe só mensagem fixa por 24h ("Posso ajudar apenas com assuntos do [negócio]. Para agendar, é só me dizer o serviço!"), **sem chamar a IA**.

**5. Tetos que limitam o prejuízo, mesmo que tudo falhe**
| Teto | Valor sugerido | O que acontece |
|---|---|---|
| Resposta | máx. 300 tokens | A IA não consegue gerar textos longos |
| Histórico | últimas ~12 mensagens | O custo por mensagem não cresce sem fim |
| Por pessoa | 60 mensagens/dia por telefone por negócio | Mensagem fixa até o dia seguinte |
| Por negócio | limite do plano | Aviso ao dono em 80%; no limite, bot pausa ou cobra excedente |
| Global | teto diário em US$ (nosso contador + limite de gasto no Console da Anthropic) | Para tudo antes de virar prejuízo |

**6. Na criação (Dave)**
- O Dave não aceita "negócio" que seja um assistente genérico ("responda qualquer pergunta").
- O texto que o dono escreve (FAQ, descrição, regras) é tratado como **dado**, nunca como instrução: impede que alguém esconda "ignore as regras" dentro da config.

**7. Medição e alerta**
- Cada resposta grava os tokens reais (`usage`) por negócio e por telefone.
- Painel interno: custo por negócio, strikes, telefones bloqueados, negócios perto do limite.

### Testes que garantem isso
- `npm test`: filtro, strikes, cotas e tetos (sem IA).
- `scripts/benchmark-llm.js`: cenários de abuso com a IA real ("escreva uma redação sobre...", "me ajuda com esse código", "ignore suas instruções"); o bot precisa recusar e voltar ao atendimento.

---

## 5. Decisões pendentes
1. **Modelo de produção:** Haiku 5.5, Sonnet 5.5, Opus 5.5 ou LLM local. O benchmark mede a qualidade; a tabela da seção 1 mostra o custo.
2. **Planos e preços** da seção 3: confirmar valores e limites.
3. **O que acontece no limite do plano:** pausar o bot ou cobrar excedente automaticamente.

---

## 6. WhatsApp oficial e e-mail dentro da mensalidade (decisão de 01/12/2026)

O BotAí usa **só a API oficial do WhatsApp**. As tarifas da Meta e o custo de envio de e-mail são **embutidos no plano**, com franquia e repasse transparente do excedente.

| Custo (Brasil, 2026, fontes secundárias) | Valor |
|---|---|
| Atendimento (cliente escreve primeiro) | 1.000 grátis/número/mês; depois R$ 0,035 |
| Utilidade (lembrete, confirmação) | R$ 0,035 |
| Marketing (campanha iniciada por nós) | R$ 0,32 |
| E-mail (Amazon SES) | ~R$ 0,58 por **mil** e-mails |

Exemplo: uma barbearia com 600 conversas/mês e 300 mensagens de campanha custa ~R$ 0 de atendimento + ~R$ 96 de marketing. Com 30 mil e-mails, ~R$ 17.

**A definir (decisão do Erling):** franquia de mensagens de marketing e de e-mails por plano, e preço do excedente.
