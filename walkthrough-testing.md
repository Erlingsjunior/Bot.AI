# Guia de Testes e Arquitetura Multi-Tenant

Este documento explica como testar o sistema BotAI e como funciona a personalização para múltiplos clientes.

## 1. Como Funciona a Personalização (Multi-Tenant)?

O "segredo" do BotAI é que ele não é um único bot, mas uma **fábrica de bots**.

### A Lógica
1.  **Identificação**: Quando uma mensagem chega, o sistema olha o número de telefone de destino (no WhatsApp) ou o ID simulado.
2.  **Mapeamento**: O `client-mapper.js` diz: "O número X pertence à Barbearia Y".
3.  **Carregamento Dinâmico**: O `PromptBuilder` carrega o arquivo JSON específico daquela barbearia (`src/config/clients/barbearia-y.json`).
4.  **Construção do Prompt**: O sistema monta um "cérebro" novo para a IA naquele milissegundo, injetando:
    *   Nome e Personalidade da Barbearia Y.
    *   Lista de Serviços e Preços da Barbearia Y.
    *   Horários da Barbearia Y.
5.  **Resposta**: A IA responde agindo como se fosse funcionária daquela barbearia específica.

Isso significa que o **mesmo servidor** pode atender 1.000 empresas diferentes, e cada uma terá um bot que fala e age de forma única.

---

## 2. Passo a Passo para Testar

### Pré-requisitos
*   **LM Studio** rodando (servidor local na porta 1234).
*   **Node.js** instalado.

### Passo 1: Iniciar o Servidor
Abra um terminal e rode:
```bash
npm start
```
Você verá logs indicando que o sistema carregou e está pronto.

### Passo 2: Testar o Onboarding (Criar um Novo Bot)
Vamos simular que você é um dono de negócio criando seu bot.

1.  Abra um **novo terminal** (mantenha o servidor rodando).
2.  Use o script de teste de chat para falar com o "BotAI" (o robô que cria robôs):
    ```bash
    npm run test:chat
    ```
3.  Quando pedir o **Client ID**, digite: `botai-onboarding`
4.  Converse com ele! Responda as perguntas:
    *   "Quero criar um bot"
    *   Nome: "Pizzaria do Luigi"
    *   Email: "luigi@pizza.com"
    *   Telefone do Bot: "11988887777" (Use um número fictício diferente)
    *   Ramo: "Pizzaria"
    *   Serviços: "Pizza Calabresa R$50, Pizza Mussarela R$45"
    *   Funcionários: "Luigi, Mario"
    *   Horários: "18h as 23h"

5.  No final, ele vai gerar um **Link de Autenticação do Google**.
    *   **Ação**: Copie e cole esse link no seu navegador.
    *   Faça login com uma conta Google (pode ser a sua pessoal para teste).
    *   Autorize o acesso.
    *   Você verá uma tela de "Conectado com Sucesso".

### Passo 3: Testar o Novo Bot Criado
Agora que a "Pizzaria do Luigi" existe no sistema (arquivo JSON criado em `src/config/clients/`), vamos falar com ela.

1.  Rode o script de chat novamente:
    ```bash
    npm run test:chat
    ```
2.  **Client ID**: Digite o telefone que você escolheu (ex: `11988887777`).
3.  **Mensagem**: "Oi, quais sabores vocês tem?"
4.  **Resultado Esperado**:
    *   O bot deve responder como "Assistente da Pizzaria do Luigi".
    *   Ele deve listar as pizzas que você cadastrou.
    *   Ele **NÃO** deve falar de corte de cabelo (que é do outro cliente).

### Passo 4: Testar a Barbearia (Comparação)
Para provar que são bots diferentes:

1.  Rode o chat novamente:
    ```bash
    npm run test:chat
    ```
2.  **Client ID**: `barbearia-estilo` (ou o número configurado para ela).
3.  **Mensagem**: "Oi, quais serviços vocês tem?"
4.  **Resultado**: Ele vai listar "Corte de Cabelo", "Barba", etc.

---

## 3. Testes Automatizados

Criamos scripts específicos para validar as funcionalidades sem precisar conversar manualmente:

### Teste de Personalização (Multi-Tenant)
Demonstra que o código carrega configurações diferentes para clientes diferentes.
```bash
node test-multi-tenant-chat.js
```

### Teste de Trial (Período de Teste)
Verifica se o sistema bloqueia o usuário quando o teste expira.
```bash
node test-trial.js
```

### Teste de OAuth2 (Google Calendar)
Verifica se a geração de links de autenticação está correta.
```bash
node test-oauth.js
```

---

## 4. Como Simular Expiração do Trial

Para ver o bloqueio acontecendo:

1.  Abra o arquivo `data/db.json`.
2.  Encontre o cliente que você criou (procure pelo ID/Telefone).
3.  Na seção `trial`, mude o `endDate` para uma data no passado (ex: "2023-01-01...").
4.  Tente enviar uma mensagem para esse bot usando `npm run test:chat`.
5.  **Resultado**: O bot deve responder imediatamente com uma mensagem de bloqueio ("Período de teste expirou") e não processar sua mensagem na IA.
