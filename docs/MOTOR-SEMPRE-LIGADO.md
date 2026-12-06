# Motor sempre ligado (no seu PC)

O motor continua **no seu computador**. A IA é que está na nuvem (pela API);
o motor é quem recebe as mensagens do site, guarda as conversas e chama a IA.
Este guia deixa o motor mais forte aí mesmo.

Legenda: **[VOCÊ]** = só você pode fazer (conta, senha, cartão, chaves, botão de
administrador). **[CLAUDE]** = eu faço depois, com o seu OK.

---

## O que já está pronto no código

| O quê | Como funciona |
|---|---|
| **Checagem de saúde sem IA** | `/health` agora responde na hora e **não chama a IA** (antes cada acesso fazia uma pergunta à IA e mostrava números das conversas para qualquer um). A checagem completa, que chama a IA, virou `/api/admin/health-completo` e só funciona com a chave de admin. |
| **Cópia de segurança diária** | Ao ligar e de hora em hora o motor confere: se ainda não há cópia de hoje, copia `data/db.json` para `data/copias/db-AAAA-MM-DD.json`. Guarda as **últimas 14**. Banco estragado nunca vira cópia. |
| **Vigia** (`npm run vigia`) | Liga o motor e cuida dele: se cair, liga de novo (espera 2 s, 4 s, 8 s… até 1 min). De minuto em minuto pergunta `/health`; se o motor travar 3 vezes seguidas, desliga e liga de novo. Tudo vai também para `data/motor.log`. |
| **Aviso de queda** | Toda queda, travada e volta aparece no `npm run monitor` **em vermelho, com som**. |
| **Ligar com o Windows** | `scripts/ligar-com-o-windows.ps1` cria a tarefa "BotAi Motor", que liga o vigia quando o Windows inicia, mesmo antes de você entrar na sua conta. |

Comandos do dia a dia:

```powershell
npm run vigia
```
liga o motor com o vigia (use no lugar do `npm start`)

```powershell
npm run monitor
```
mostra as conversas ao vivo e os avisos de queda

---

## Parte A — Ligar sozinho com o Windows

1. **[VOCÊ]** Feche o `npm start` que estiver aberto (porta 3001).
2. **[VOCÊ]** Abra o PowerShell **como administrador** (botão direito → *Executar como administrador*), entre na pasta do BotAi e rode:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\ligar-com-o-windows.ps1
   ```
   Ele pergunta se quer ligar agora: responda `s`.
3. **[VOCÊ]** No LM Studio, ligue a opção de **iniciar o servidor junto com o computador** (nas configurações do LM Studio, procure algo como *"Run LLM server on login"*). Sem o LM Studio ligado, o motor usa a reserva (NVIDIA e, por último, o Claude, que é pago).
   O vigia aguenta o LM Studio demorar a carregar: ele tenta de novo até dar certo.
4. Para conferir: reinicie o PC e, sem abrir nada, acesse `http://localhost:3001/health`.

Para desfazer:
```powershell
powershell -ExecutionPolicy Bypass -File scripts\ligar-com-o-windows.ps1 -Remover
```

---

## Parte B — Endereço fixo e grátis: `api.tisunami.com`

Hoje o site fala com o motor por um túnel provisório (`…trycloudflare.com`), que
**muda de endereço** sempre que é religado. O túnel fixo do Cloudflare é grátis
e o endereço nunca muda; serve também para o Teams depois.

> ⚠️ **Descoberta importante:** hoje quem cuida do endereço `tisunami.com` é a
> **Vercel** (`ns1.vercel-dns.com`). O túnel fixo do Cloudflare exige que esse
> cuidado passe para o **Cloudflare** (plano grátis). O site continua na Vercel;
> só muda quem "anota" os endereços. O cuidado é copiar **todos** os registros
> (principalmente os de e-mail), senão o e-mail `@tisunami.com` pode parar.

1. **[VOCÊ]** Criar conta grátis em cloudflare.com.
2. **[VOCÊ]** *Add a site* → `tisunami.com` → plano **Free**.
3. **[VOCÊ + CLAUDE]** Conferir os registros: o Cloudflare copia sozinho a maioria.
   Abra na Vercel *Domains → tisunami.com* e compare a lista com a do Cloudflare,
   um por um (MX e TXT de e-mail, `www`, verificações). Posso fazer essa
   comparação com você na tela.
   Os registros do site (os que apontam para a Vercel) ficam com a **nuvem cinza** (*DNS only*).
4. **[VOCÊ]** Onde o domínio foi comprado, trocar os *nameservers* para os dois
   que o Cloudflare mostrar. Leva de minutos a algumas horas para valer.
5. **[VOCÊ]** No Cloudflare: *Zero Trust → Networks → Tunnels → Create a tunnel*
   → tipo **Cloudflared** → nome `botai-motor` → escolha **Windows**.
   Ele mostra um comando com uma chave longa (`cloudflared.exe service install …`).
   Rode esse comando no PowerShell **como administrador**. A chave é segredo:
   não cole em lugar nenhum além desse comando.
   O `cloudflared` já está instalado no seu PC, e o comando faz o túnel ligar sozinho com o Windows.
6. **[VOCÊ]** Ainda no túnel, *Public Hostname*: subdomínio `api`, domínio
   `tisunami.com`, serviço `HTTP` → `localhost:3001`.
7. **[CLAUDE]** Testar `https://api.tisunami.com/health` e o chat da Marina por esse endereço.
8. **[CLAUDE, com seu OK]** Trocar `VITE_BOTAI_API_URL` no Vercel (projeto
   tisunami-landing) para `https://api.tisunami.com` e publicar o site de novo.
9. **[CLAUDE, com seu OK]** Desligar o túnel provisório (`trycloudflare`).

> Caminho alternativo, se preferir não mexer no domínio agora: o **Tailscale
> Funnel** (grátis) dá um endereço fixo do tipo `https://seu-pc.algo.ts.net`,
> sem tocar no `tisunami.com`. Funciona para o site e para o Teams; só não fica
> com o nome `api.tisunami.com`.

---

## Parte C — Avisos

- **Já funciona:** queda, travada e volta do motor aparecem no `npm run monitor`
  (vermelho + som) e ficam em `data/motor.log`.
- **Próximo passo:** levar esse aviso para o **chat do Tagged**. O canal do Tagged
  ainda não existe no motor; quando existir, basta ligá-lo na função
  `avisarDono()` do `scripts/vigia.js`.
- **Se o PC inteiro desligar** (falta de luz, internet caiu), nada no PC consegue
  avisar. Para isso é preciso um vigia de fora, por exemplo o UptimeRobot (grátis):
  **[VOCÊ]** cria a conta e manda ele olhar `https://api.tisunami.com/health` a cada 5 min,
  avisando por e-mail ou Telegram.

---

## Se o banco estragar

1. Pare o motor (tarefa "BotAi Motor" ou Ctrl+C no vigia).
2. Copie a cópia do dia anterior por cima do banco:
   ```powershell
   Copy-Item data\copias\db-2026-12-05.json data\db.json
   ```
3. Ligue de novo.

---

## Endereços que o motor atende

Públicos (o site usa):

| Endereço | Para quê |
|---|---|
| `GET /` | página inicial do motor |
| `GET /health` | "estou vivo?" — sem IA, sem gasto |
| `POST /api/web-chat` | conversa do chat do site (Marina e outros bots) |
| `GET /chat/:clientId`, `/widget.js`, `/demo` | a janela do chat e o código para colocar em sites |
| `GET /avatares/...`, `/avatar/:clientId` | rostos dos bots |
| `POST /api/onboarding/...` | conversa com o Dave (criar bot, catálogo, teste, pagamento) |
| `GET /api/modelos/:perfil/:catalogo` | planilha modelo de catálogo |
| `POST /webhook/whatsapp`, `/webhook/payment` | recebem avisos do WhatsApp e do pagamento |
| `GET /auth/google/callback` | volta do login do Google Agenda |

Só com a chave de admin (`ADMIN_KEY` do `.env`):

| Endereço | Para quê |
|---|---|
| `GET /api/admin/health-completo` | checagem completa (**chama a IA**, pode gastar) |
| `POST /api/message` | testar uma mensagem como se fosse WhatsApp |
| `GET/DELETE /api/conversation/:phone` | ver / apagar uma conversa |
| `GET /api/appointments`, `POST /api/appointments/:id/cancel` | agenda |
| `GET /api/stats` | números gerais |
| `GET /auth/google` | ligar o Google Agenda |
| `POST /api/admin/payments/:clientId/confirm` | confirmar PIX manual |
| `POST /api/admin/resumo-do-dia` | mandar o resumo do dia agora |
