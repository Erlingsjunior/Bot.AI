# Especialista Microsoft 365 + Copilot — Etapa 1: base de conhecimento

O agente tem uma **pasta própria** (`src/agentes/especialista-m365/`) e uma **base de conhecimento**
em disco (`data/conhecimento/bases/m365/`, fora do Git). A cada pergunta, a busca escolhe os
melhores trechos da base, eles entram no roteiro da IA com o link da fonte, e a resposta termina
com "Segundo a documentação da Microsoft: link".

## Como usar (uma vez por máquina/servidor)

```bash
npm run conhecimento:modelo   # baixa o modelo de busca (118 MB, fica em data/modelos/)
npm run conhecimento:baixar   # lê as páginas das fontes LIGADAS (só texto, em data/conhecimento/paginas/)
npm run conhecimento:montar   # pedaços + vetores → data/conhecimento/bases/m365/
npm run conhecimento:avaliar  # placar das 40 perguntas (relatório em reports/especialista-m365/)
```

- Rodar `montar` de novo só recalcula os pedaços que mudaram (o resto é reaproveitado).
- O servidor lê a base pronta na partida: **nada é recalculado a cada reinício**.
- Placar com a opinião da IA (gasta alguns centavos de API): `node scripts/conhecimento/avaliar.js --juiz`.

## Fontes e licenças

Conferido em 04/12/2026, repositório por repositório. **Só entra na base o que tem licença aberta.**
A lista completa, com a prova de cada licença, está em `scripts/conhecimento/fontes.js`.

| Fonte | Licença | Situação |
|---|---|---|
| Power Automate (Microsoft Learn) | CC BY 4.0 (repositório público `MicrosoftDocs/power-automate-docs`) | **ligada** (179 páginas) |
| Microsoft 365 Copilot: agentes e conectores (Microsoft Learn) | CC BY 4.0 (`MicrosoftDocs/m365copilot-docs`) | **ligada** (36 páginas) |
| Microsoft 365 Copilot / Copilot Chat: uso e adoção | Termos de Uso da Microsoft (repositório privado) | desligada |
| Copilot Studio | Termos de Uso da Microsoft (repositório privado) | desligada |
| Teams, SharePoint e OneDrive (voltado a administradores) | Termos de Uso da Microsoft | desligada |
| Treinamentos do Learn (Copilot para RH, finanças, TI…) | Termos de Uso da Microsoft | desligada |
| support.microsoft.com (Word, Excel, Outlook…), adoption.microsoft.com (biblioteca de cenários), galeria de prompts | Termos de Uso da Microsoft | **só link**, nunca copiar |

O que isso quer dizer:

- **CC BY 4.0** deixa usar, adaptar e usar comercialmente, desde que se dê crédito e o link.
  Cada pedaço guarda a licença e o link da página; a resposta cita a fonte.
- Os **Termos de Uso da Microsoft** valem para tudo que não tem licença aberta e permitem
  apenas uso pessoal e não comercial; copiar para um produto pago exige autorização por escrito.
  Ao contrário do que se imaginava, **a maior parte do conteúdo de uso do dia a dia (Copilot,
  Word, Excel, Teams) não é CC BY**.
- Caminhos para ampliar com segurança: (1) a etapa 2 (receitas por área escritas com palavras
  nossas); (2) a Acronsoft, como parceira Microsoft, pedir autorização ou usar materiais de
  parceiro liberados para isso; (3) consulta ao vivo pelo serviço oficial de busca do Microsoft
  Learn para agentes de IA (`learn.microsoft.com/api/mcp`), sem guardar cópia — avaliar os termos antes.
- Ligar uma fonte desligada é uma linha em `fontes.js` (`ativa: true`) mais `baixar` e `montar`.

## Busca: como funciona e o modelo escolhido

A busca é **mista**: por significado (vetores) e por palavras (para nomes exatos como
"XLOOKUP" ou "Planner"), juntando as duas listas. Se o modelo falhar, fica só a de palavras —
o atendimento nunca para. Os vetores ficam num arquivo binário ao lado dos pedaços.
Teste com 50 mil pedaços: 23 ms por pergunta e 77 MB de memória.

Comparação feita com as 40 perguntas (mesmos 2.330 pedaços; pontos do juiz = trechos
suficientes para responder bem, "sim" vale 1 e "parcial" ½):

| Opção | Qualidade (juiz, de 40) | Tempo por pergunta | Custo | Simplicidade |
|---|---|---|---|---|
| **multilingual-e5-small dentro do Node** (escolhido) | 10,5 (12 só por significado) | ~13 ms | zero | roda junto do servidor, sem internet, sem chave |
| NVIDIA nemotron-embed-1b (serviço) | 14,5 | ~180 ms | chave de testes hoje; para produção precisa de contrato | depende de internet; o filtro deles **recusou 3 trechos** da documentação da Microsoft |
| LM Studio nomic (a busca dos robôs de hoje) | 11 | ~10 ms | zero | exige o LM Studio ligado numa máquina com placa de vídeo; fraco em português (9 só por significado) |

Por que o modelo local: é grátis, não depende de ninguém e é bom o bastante. O serviço da
NVIDIA acertou um pouco mais (uns 4 pontos), mas é 14 vezes mais lento, depende de internet
e de contrato, e recusou parte do conteúdo. **A diferença entre modelos é pequena perto da falta
de conteúdo** (ver placar). Trocar depois é simples: `CONHECIMENTO_EMBEDDINGS=nvidia` no `.env`
e `node scripts/conhecimento/montar.js --modelo nvidia`. Serviços pagos como OpenAI e Voyage não
foram medidos (não há chave); o custo deles para uma base deste tamanho é de centavos.

Chaves ficam só no `.env`: `NVIDIA_API_KEY` (opcional) e `ANTHROPIC_API_KEY` (juiz do placar).

## Placar (04/12/2026)

- A base atual tem material bom para **7** das 40 perguntas, parcial para 19 e nenhum para 14
  (opinião da IA juntando tudo o que as buscas acharam).
- Onde há material, a busca escolhida traz trechos úteis nos 5 primeiros em boa parte das vezes
  (10,5 de 26 pontos possíveis); Gestão e TI vão melhor; Vendas e Escritório quase não têm
  material (Copilot no Outlook, Excel e Word não está em fonte aberta).
- Conclusão: o motor de busca está pronto e aguenta crescer; **o que falta é conteúdo** — é
  exatamente a etapa 2.

## Ligação com o motor

- `src/agentes/<id>/config.json`: config do agente (mesmo formato dos robôs) + `conhecimento`
  (`base`, `trechos` — padrão 10, máximo 20 — e `citarFonte`). O motor procura primeiro a pasta
  do agente e depois `src/config/clients/<id>.json`: os robôs atuais não mudam.
- `src/agentes/especialista-m365/prova/perguntas.json`: as 40 perguntas por área com o que a
  resposta precisa conter.
- Nome "Maia", persona, vendas e catálogo da Acronsoft são provisórios (etapa 3). Pontos que a
  etapa 3 precisa tratar: as regras gerais dos robôs falam em "atender pelo WhatsApp" e consideram
  "escrever e-mails" fora do escopo, e a resposta tem limite de 450 tokens; um especialista que
  ensina precisa de regras e limite próprios.

## Biblioteca nossa: carrossel de assuntos, receitas e colheita

**Regra de ouro:** na hora da pergunta o agente consulta **só a nossa biblioteca** (em disco, em
milissegundos). A internet só é lida pela **colheita**, que roda de tempos em tempos.

### Carrossel de assuntos (índice alfanumérico)

- `src/agentes/especialista-m365/assuntos.json`: 8 **áreas** (RH, VEN, ALM, ESC, FIN, JUR, GES, TI)
  e 14 **aplicativos** (CPC Copilot, AGT agentes, WRD, EXL, PPT, OUT, TMS, ODR, SPO, LOP, PLN, TDO,
  FRM, PAU), cada um com termos de busca.
- Toda receita tem código `ÁREA-APP-NN` (ex.: `VEN-OUT-01` = Vendas › Outlook › receita 1) e todo
  trecho de documentação ganha códigos de assunto na montagem.
- Na pergunta, o mapa descobre os assuntos (microssegundos, por termos) e a busca abre **só essas
  gavetas** quando elas têm material suficiente; se a gaveta é pequena, procura em tudo e dá um
  empurrão a quem é do assunto. É o "começar perto da resposta", por assunto.

### Receitas (o conteúdo nosso)

- Ficam em `data/conhecimento/receitas/*.md` (fora do Git: patrimônio, e o repositório é público).
  Formato descrito em `scripts/conhecimento/receitas.js`.
- `npm run conhecimento:receitas` monta a base `m365-receitas`.
- No prompt: até 2 receitas que **batem de verdade** com a pergunta (semelhança ≥ 0,875) vêm
  primeiro, inteiras; a documentação vira apoio curto (3 trechos de até 450 letras, sem repetir o
  link que a receita já indica). Sem receita, vão 6 trechos de documentação.
- `origem:` (de onde aprendemos a dica) é interno: não vai para o cliente. `leia:` vai, como
  "Para ler mais".

### Colheita (de tempos em tempos)

```bash
npm run conhecimento:colher -- --seco          # só mostra o que leria
npm run conhecimento:colher -- --max 5         # lê até 5 artigos novos por fonte
npm run conhecimento:receitas                  # atualiza a base de receitas
```

- Fontes em `scripts/conhecimento/colheita-fontes.js`: blogs oficiais (Microsoft 365, Power
  Automate, Copilot Studio, Tech Community de Excel, Teams, Planner e Insider), o fórum de
  Microsoft 365 Copilot da Tech Community, blogs de especialistas (MVPs) e Microsoft News Brasil.
- Para cada artigo novo: confere o robots.txt (fica de fora o site que proíbe, ou que pede para
  IA não usar o conteúdo); lê o texto só na memória; a IA tira de 0 a 3 dicas práticas e as
  **reescreve com nossas palavras**, em português; descarta dica repetida; grava como
  `verificado: pendente (colheita)` em `data/conhecimento/receitas/colheita/AAAA-MM-DD.md`.
- `data/conhecimento/colheita/lidos.json` guarda o que já foi lido: rodar de novo só lê o novo.
- YouTube e Reddit ficam de fora (termos de uso). Ficaram de fora por pedido dos próprios sites:
  tomriha.com, chandoo.org, sharepointdiary.com, canaltech.com.br, olhardigital.com.br.
- Português aberto é raro: o grosso vem do inglês e vira receita em português.
- Antes de uma receita colhida virar `verificado: sim`, alguém da equipe confere os passos.

### Resultado (04/12/2026)

| | antes | agora |
|---|---|---|
| Biblioteca tem material bom para a pergunta (juiz, 40 perguntas) | 7 | 20 (+16 parcial) |
| Pontos da busca: documentação / receitas | 10,5 | 11 / 21,5 |
| Parte da biblioteca no prompt (≈ tokens por pergunta) | 2.141 | 1.228 |
| Tempo de busca por pergunta | 6,7 ms | 6,2 ms |
| Perguntas respondidas com receita da casa | 0 | 22 de 40 |

- 43 receitas: 14 escritas pela equipe (pensando nas perguntas da prova, o que favorece o placar)
  e 29 da primeira colheita (23 artigos, ≈110 mil tokens).
- Fórum: o feed traz só a pergunta, sem as respostas; dica de fórum precisa ler a conversa
  inteira (próximo passo).
- O resto do prompt (≈2.900 tokens) são as regras gerais dos robôs: enxugar é trabalho da etapa 3.

## Mapa completo, verificação e compêndio (05/12/2026)

- **Mapa:** `temas.json` tem 15 áreas e 105 temas (30 de compliance). Lista legível em
  [mapa-de-areas.md](mapa-de-areas.md). `npm run conhecimento:cobertura` mostra o que está coberto
  e o que falta (relatório em `reports/especialista-m365/cobertura-*.md`).
- **Verificador (nada errado entra):** toda dica passa por `scripts/conhecimento/ia.js →
  verificarDica`, que pesquisa **só** nas fontes oficiais da Microsoft e confere cada passo, a
  licença, se o recurso existe hoje e se algum passo pode causar dano. O resultado pode ser:
  - **confirmada:** entra com `verificado: ia AAAA-MM-DD (confiança)` e um link oficial;
  - **corrigida:** é reescrita já corrigida;
  - **descartada:** vai para `receitas/_descartadas/` com o motivo. Confiança baixa também é
    descartada.

  O link `leia:` só vale se a busca de fato encontrou aquela página. Custa cerca de US$ 0,30 a
  0,70 por dica.
- **Só receita verificada entra no agente** (`montar.js --receitas`; `--incluir-pendentes` para
  testes). `npm run conhecimento:verificar` confere as pendentes; `--refazer` revê as já
  verificadas (bom fazer de tempos em tempos, porque a Microsoft muda os menus).
- **Fóruns:** lê a conversa inteira (pergunta e respostas) pelo feed da própria conversa na Tech
  Community (8 fóruns). A pergunta vai para o **compêndio** (`data/conhecimento/perguntas/compendio.json`),
  em português, geral e sem dados da pessoa. Perguntas iguais somam "vezes".
- **Colheita dirigida:**
  - `--temas` pesquisa na internet os temas vazios do mapa (prioridade e compliance primeiro);
  - `--responder` pesquisa a solução das perguntas abertas mais frequentes do compêndio.

  Nos dois casos, cada dica achada passa pelo verificador.
- **Modelo:** Claude Opus 5.5 (`COLHEITA_MODELO` para trocar). Se o modelo recusar um pedido, o
  próprio serviço tenta com outro modelo.

## ⛔ API paga desligada para desenvolvimento (decisão do Erling, 05/12/2026)

- A API paga da Anthropic fica **só para o produto no ar** (o agente atendendo os colaboradores).
- `colher.js`, `verificar.js` e `avaliar.js --juiz` param com aviso, a menos que rodem com
  `PERMITIR_API_PAGA=1` (trava em `scripts/conhecimento/api-paga.js`). Mesmo liberados, usam o
  modelo mais barato (Claude Haiku 5.5) por padrão.
- A pesquisa em blogs e fóruns, a escrita das receitas e a conferência nas páginas oficiais são
  feitas nas **sessões de trabalho com o Claude**, gravando direto em `data/conhecimento/receitas/`
  com `verificado: sim (sessão AAAA-MM-DD)` e o link oficial em `leia:`.
- Placar das 40 perguntas: só busca local (`npm run conhecimento:avaliar`, sem `--juiz`).
- `colher.js --seco` (só lista) e `cobertura.js` não usam a API e continuam liberados.
