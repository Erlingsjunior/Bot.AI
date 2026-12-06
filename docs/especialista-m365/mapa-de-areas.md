# Mapa de áreas e temas do Especialista Microsoft 365 + Copilot

Fonte: `src/agentes/especialista-m365/temas.json` (o que a colheita procura) e `assuntos.json` (códigos de área e aplicativo).
🛡️ = tema de compliance (LGPD, retenção, trilha de auditoria, segregação de funções, uso responsável de IA). Prioridade 1 = encher primeiro.
**15 áreas, 105 temas, 30 de compliance.**


## RH — Recursos humanos

- Recrutamento e seleção (vaga, triagem, entrevistas) — prioridade 1 · CPC, WRD, OUT, BKG, FRM
- Integração de novos funcionários (onboarding) — prioridade 1 · PAU, SPO, TMS, AGT, PLN
- Férias, folgas e ausências — prioridade 1 · PAU, OUT, SPO
- Avaliação de desempenho e feedback — prioridade 2 · CPC, WRD, FRM, VIV
- Treinamento e desenvolvimento (T&D) — prioridade 2 · VIV, STR, FRM, TMS
- Comunicação interna e clima — prioridade 2 · VIV, SPO, FRM, TMS
- Desligamento (offboarding) e devolução de acessos — prioridade 2 · PAU, ENT, ODR
- Agente que responde dúvidas sobre políticas internas — prioridade 1 · AGT, SPO
- 🛡️ LGPD de dados de funcionários e candidatos (acesso restrito, retenção) — prioridade 1 · PVW, SPO, ENT
- 🛡️ Copilot sem expor salários e dados de RH (supercompartilhamento) — prioridade 1 · PVW, SPO, CPC

## VEN — Vendas

- Prospecção e preparação de reunião com cliente — prioridade 1 · CPC, TMS, OUT
- Propostas, orçamentos e follow-up — prioridade 1 · WRD, OUT, CPC
- Funil, metas e previsão de vendas — prioridade 1 · EXL, PBI, CPC
- Captura e distribuição de leads — prioridade 1 · FRM, PAU, TMS, LST
- Agente de catálogo, preços e argumentos de venda — prioridade 2 · AGT, SPO
- Copilot com CRM (Dynamics, Salesforce) e Copilot for Sales — prioridade 2 · CPC, OUT, TMS
- 🛡️ LGPD de leads e clientes (consentimento, dado em canal fechado) — prioridade 1 · PVW, TMS, SPO
- 🛡️ Gravação e transcrição de reuniões com cliente (aviso e retenção) — prioridade 2 · TMS, PVW

## SAC — Atendimento ao cliente e pós-venda

- Caixa de e-mail compartilhada e respostas padrão — prioridade 1 · OUT, CPC
- Registro e acompanhamento de chamados de clientes — prioridade 1 · LST, PAU, FRM, TMS
- Agente com base de respostas para o atendimento — prioridade 1 · AGT, SPO
- Pesquisa de satisfação e análise de reclamações — prioridade 2 · FRM, EXL, CPC
- Agendamento de visitas e atendimentos — prioridade 2 · BKG, OUT
- 🛡️ Guarda de registros de atendimento e dados do cliente (LGPD) — prioridade 2 · PVW, OUT

## MKT — Marketing e comunicação

- Textos de campanha, posts e newsletters com Copilot — prioridade 1 · CPC, WRD, OUT
- Imagens e vídeos (Designer, Clipchamp) — prioridade 1 · CPC, STR, PPT
- Calendário editorial e campanhas — prioridade 2 · PLN, LST, LOP
- Pesquisas de mercado e análise de resultados — prioridade 2 · FRM, EXL, PBI
- Eventos e webinars — prioridade 2 · TMS, BKG, FRM
- Modelos com a marca da empresa (PowerPoint e Word) — prioridade 2 · PPT, WRD, SPO
- 🛡️ Uso responsável de IA: direitos de imagem, autoria e revisão humana — prioridade 1 · CPC
- 🛡️ LGPD em listas de contatos e campanhas — prioridade 2 · PVW, EXL

## CMP — Compras e suprimentos

- Requisição e aprovação de compras por alçada — prioridade 1 · PAU, LST, FRM, TMS
- Cotação e comparação de fornecedores — prioridade 1 · EXL, CPC, OUT
- Cadastro e avaliação de fornecedores — prioridade 2 · LST, FRM, PBI
- Notas fiscais e documentos de fornecedor (extração com IA) — prioridade 1 · PAU, ODR, SPO
- 🛡️ Segregação de funções e trilha de auditoria nas compras — prioridade 1 · PAU, PVW, SPO

## ALM — Almoxarifado, estoque e logística

- Controle de estoque (entradas, saídas, estoque mínimo) — prioridade 1 · EXL, LST, PAP
- Alerta de estoque mínimo e reposição — prioridade 1 · PAU, TMS, EXL
- Inventário com celular (contagem, código de barras, fotos) — prioridade 1 · PAP, LST, FRM
- Requisição interna de materiais — prioridade 2 · FRM, PAU, LST
- Recebimento e conferência de mercadorias — prioridade 2 · PAP, PAU, SPO
- Indicadores (giro, ruptura, curva ABC) — prioridade 2 · EXL, PBI, CPC
- Entregas, rotas e comunicação com transportadoras — prioridade 3 · LST, PAU, OUT
- 🛡️ Rastreabilidade e inventário auditável (quem mexeu, quando) — prioridade 1 · LST, SPO, PVW

## OPR — Operações, produção e qualidade

- Procedimentos operacionais (POP) e instruções de trabalho — prioridade 2 · WRD, SPO, AGT, STR
- Checklists e inspeções no celular — prioridade 2 · FRM, PAP, LST
- Ocorrências, não conformidades e ações corretivas — prioridade 2 · LST, PAU, PLN
- Escalas, turnos e trabalhadores de linha de frente — prioridade 3 · TMS
- 🛡️ Controle de documentos da qualidade (versão aprovada, ISO) — prioridade 2 · SPO, PAU, PVW

## FIN — Financeiro, contabilidade e fiscal

- Análise de despesas e custos — prioridade 1 · EXL, CPC, PBI
- Reembolso e adiantamentos com aprovação — prioridade 1 · PAU, FRM, LST
- Contas a pagar: boletos, notas e vencimentos — prioridade 1 · PAU, OUT, EXL
- Fechamento do mês, conciliação e relatórios — prioridade 1 · EXL, CPC, PBI
- Orçamento e previsão (forecast) — prioridade 2 · EXL, PBI, CPC
- Fórmulas e análises no Excel com IA (PROCX, dinâmica, Python) — prioridade 1 · EXL, CPC
- 🛡️ Trilha de auditoria, alçadas e segregação de funções — prioridade 1 · PAU, SPO, PVW
- 🛡️ Guarda de documentos fiscais pelo prazo legal — prioridade 1 · PVW, SPO
- 🛡️ Planilhas confidenciais: rótulos, proteção e compartilhamento — prioridade 1 · PVW, EXL, ODR

## JUR — Jurídico e contratos

- Leitura e resumo de contratos — prioridade 1 · WRD, CPC
- Comparar versões e revisar alterações — prioridade 1 · WRD, CPC
- Gestão de contratos: prazos, vencimentos e renovações — prioridade 1 · LST, PAU, SPO
- Assinatura eletrônica e aprovações — prioridade 2 · PAU, SPO, WRD
- Modelos de documentos e cláusulas padrão — prioridade 2 · WRD, SPO, AGT
- 🛡️ Retenção legal e busca de documentos (eDiscovery) — prioridade 2 · PVW
- 🛡️ Documentos confidenciais e Copilot (rótulos, quem pode ver) — prioridade 1 · PVW, SPO, CPC

## CPL — Compliance, riscos, auditoria e privacidade (LGPD)

- 🛡️ Governança do Copilot: o que ele enxerga e supercompartilhamento — prioridade 1 · CPC, SPO, PVW
- 🛡️ Rótulos de confidencialidade (público, interno, confidencial) — prioridade 1 · PVW
- 🛡️ Prevenção de perda de dados (DLP): CPF, cartão, dados sensíveis — prioridade 1 · PVW, TMS, OUT
- 🛡️ Retenção e descarte de documentos e conversas — prioridade 1 · PVW
- 🛡️ Auditoria: quem acessou, editou, compartilhou (e o que o Copilot fez) — prioridade 1 · PVW, ENT
- 🛡️ LGPD: mapa de dados pessoais e pedidos de titulares — prioridade 1 · PVW, LST, PAU
- 🛡️ Política de uso de IA na empresa e treinamento — prioridade 1 · CPC, AGT, SPO
- 🛡️ Governança de agentes (quem cria, aprova e publica) — prioridade 1 · AGT, PAU
- 🛡️ Conformidade nas comunicações e barreiras de informação — prioridade 3 · PVW, TMS
- 🛡️ Canal de ética e denúncias (sigilo) — prioridade 2 · FRM, LST, PAU

## GES — Gestão e liderança

- Reuniões produtivas: pauta, ata e tarefas — prioridade 1 · TMS, CPC, LOP
- Indicadores e painéis da gestão — prioridade 1 · PBI, EXL, CPC
- Acompanhar a equipe: tarefas, carga e prioridades — prioridade 1 · PLN, TMS, CPC
- Preparar decisões: resumos, comparações e cenários — prioridade 2 · CPC, WRD, EXL
- Adoção do Copilot: começar, medir uso e retorno — prioridade 1 · CPC, VIV
- Caixa de entrada e agenda do gestor — prioridade 2 · OUT, CPC

## PMO — Projetos (PMO)

- Planejamento de projeto (escopo, cronograma, riscos) — prioridade 2 · PLN, LOP, CPC
- Relatório de status e comunicação com patrocinadores — prioridade 2 · CPC, PPT, LOP
- Documentação e lições aprendidas — prioridade 3 · SPO, ONE, AGT

## ESC — Escritório e rotina administrativa

- E-mail: resumir, responder e organizar — prioridade 1 · OUT, CPC
- Agenda e reuniões (marcar, achar horário) — prioridade 1 · OUT, TMS, BKG
- Documentos: escrever, revisar e transformar (Word, PowerPoint) — prioridade 1 · WRD, PPT, CPC
- Arquivos: salvar, achar, compartilhar e recuperar — prioridade 1 · ODR, SPO
- Tarefas e lembretes pessoais — prioridade 1 · TDO, PLN, OUT
- Pequenas automações do dia a dia — prioridade 1 · PAU
- Anotações e colaboração (OneNote, Loop, Whiteboard) — prioridade 2 · ONE, LOP, WBD
- Como pedir bem ao Copilot (prompts) — prioridade 1 · CPC

## TI — TI e administração do Microsoft 365

- Licenças: quem tem o quê, Copilot Chat x Microsoft 365 Copilot — prioridade 1 · CPC, ENT
- Implantação do Copilot: preparar dados e permissões — prioridade 1 · CPC, SPO, PVW
- Help desk interno: chamados e base de soluções — prioridade 1 · LST, PAU, AGT, TMS
- Teams e SharePoint: criação de equipes, sites e convidados — prioridade 2 · TMS, SPO
- Power Platform: ambientes, conectores e políticas — prioridade 2 · PAU, PAP, AGT
- Celulares e computadores da empresa (Intune) — prioridade 2 · ENT
- Recuperação de arquivos, e-mails e versões — prioridade 2 · ODR, SPO, OUT

## SEG — Segurança da informação

- 🛡️ Login seguro: MFA, senhas e acesso condicional — prioridade 1 · ENT
- 🛡️ Phishing e e-mails suspeitos (como reconhecer e reportar) — prioridade 1 · OUT, ENT
- 🛡️ Compartilhamento externo seguro (links, convidados, expiração) — prioridade 1 · ODR, SPO, TMS
- 🛡️ O que NÃO colar na IA e como o Copilot protege os dados — prioridade 1 · CPC
- 🛡️ Conta invadida ou arquivo vazado: o que fazer — prioridade 2 · ENT, PVW

## Aplicativos (códigos)

- CPC — Copilot e Copilot Chat
- AGT — Agentes (Agent Builder e Copilot Studio)
- WRD — Word
- EXL — Excel
- PPT — PowerPoint
- OUT — Outlook
- TMS — Teams
- ODR — OneDrive
- SPO — SharePoint e Listas
- LOP — Loop
- PLN — Planner
- TDO — To Do
- FRM — Forms
- PAU — Power Automate
- LST — Microsoft Lists (listas)
- PBI — Power BI
- PAP — Power Apps
- ONE — OneNote
- BKG — Bookings
- VIV — Viva (Engage, Learning, Insights, Pulse, Goals)
- STR — Vídeo (Stream e Clipchamp)
- WBD — Whiteboard
- PVW — Microsoft Purview (rótulos, DLP, retenção, auditoria)
- ENT — Entra ID, Intune e Defender (identidade, dispositivos, segurança)

## O que ainda não está no mapa (de propósito)

- Dynamics 365, Salesforce e outros sistemas de gestão (só onde o Copilot do Microsoft 365 conversa com eles).
- Ferramentas de programador (Visual Studio, GitHub Copilot, Azure) — fora do público do especialista.
- Setores específicos (saúde, educação, varejo, indústria): entram como exemplos dentro das áreas, não como áreas novas.
- Microsoft 365 para uso pessoal/família.
