# 🎭 Rostos animados dos chatbots

Todo chatbot do BotAí pode ter um **personagem com rosto animado**: uma foto no balão fechado que acena e, na janela aberta, um círculo no topo que pensa, escreve, ri, explica… A IA escolhe o gesto junto com a resposta.

Este documento tem duas partes:
1. **As regras da tela**: como o rosto troca de animação sem travar. Valem para todo chatbot, de 03/12/2026 em diante.
2. **A oficina**: o passo a passo para transformar vídeos novos num personagem.

---

## 1. Regras da tela: troca sem tranco ("dupla embreagem")

O problema que isto resolve: os trechos são curtos. Quando uma animação acabava e a outra ainda estava carregando, o rosto **travava num quadro**, piscava a foto e só depois a próxima entrava. O mesmo acontecia quando passavam duas animações seguidas, ou quando o mouse passava pelo balão.

Como num câmbio de dupla embreagem, **a próxima marcha já está engatada antes da troca**:

| Regra | Como é feita | Onde |
|---|---|---|
| **O próximo já está baixado** | Para cada emoção, o próximo trecho já fica **sorteado e baixado na memória** (blob). Ao abrir, carregam oi, pensando e escrevendo; o resto baixa quando a página está parada (respeita "economia de dados"). | `chat.html` → `prepara`, `baixa` |
| **Dois vídeos: um na tela, um na reserva** | O trecho novo é montado na reserva e só entra quando já tem quadro para mostrar. | `chat.html` → `toca`, `pronto` |
| **Esmaecimento rápido por cima** | O novo entra **por cima** em 0,22 s; o velho fica inteiro **embaixo** até ser coberto. A foto nunca aparece no meio de uma troca. | CSS `.rosto video.ativo` / `.saindo` |
| **A troca começa antes do fim** | Um vigia por quadro engata o próximo ~0,5 s antes do último quadro. Não existe imagem congelada. | `chat.html` → `vigia`, `engata` |
| **Sem loop nativo** | "Repetir" (pensando, escrevendo) é engatar **outro trecho da mesma emoção**. O loop do navegador dá um tranco na volta. | `engata` |
| **Até 2 emoções em ordem** | A IA pode mandar `"expressao": ["rindo", "explicando"]`. A segunda já baixa enquanto a primeira toca e engata nela. Mais que 2 vira pisca-pisca, então é cortado. | `decision.js` → `limpaExpressoes`; `chat.html` → `sequencia` |
| **Não corta gesto no meio sem motivo** | Escrevendo entra quando o trecho de pensar termina (`emSeguida`). A resposta da IA entra na hora (`mostra`), mas esmaecendo. | `chat.html` → `envia` |
| **Balão fechado** | O aceno vem pré-carregado, **não recomeça** se o mouse passa no meio e some esmaecendo antes do fim. | `widget.js` → `acena`, `some` |
| **Tamanho** | Em monitor grande só o **balão** cresce um pouco (`--botai-fb`, até 1,12×, a partir de 1600px de largura) para não sumir no canto. A **janela do chat fica no tamanho normal**: ampliada ficou desproporcional (Erling, 03/12/2026). O mecanismo de escala da janela (`--botai-f` + `zoom` no iframe) existe, mas fica em 1. | `widget.js` → `mede` |
| **Menos movimento** | Quem pede "reduzir movimento" no sistema vê só a foto. | os dois |

Para testar trocas no navegador, abra `/chat/<bot>?teste-rosto` e use `rostoTeste.sequencia(["rindo","explicando"])` no console.

O teste automático está em `tests/rosto-animado.test.js`. Ele confere a lista de emoções, os arquivos, as duas emoções em ordem e as regras acima.

---

## 2. A oficina: de vídeos novos a um personagem

Fica em `ferramentas/oficina-de-rostos/`. **Não precisa de ffmpeg**: o recorte, a câmera e a gravação rodam no navegador (canvas + MediaRecorder, mp4/H.264).

### O que entra

Vídeos verticais do personagem (de ~10 s cada, um por situação: acenando, rindo, pensando, escrevendo, explicando…), todos numa pasta.

### Passo a passo (o raciocínio de cada etapa)

1. **Juntar os vídeos numa pasta** (ex.: `Downloads/modelos`) e copiar `exemplo-marina-dave.json` para um `projeto.json` do lote.

2. **Subir a oficina:**
   ```
   node ferramentas/oficina-de-rostos/servidor.mjs <pasta-dos-videos> <projeto.json>
   ```
   Depois abrir `http://localhost:3010`. A `/lista` mostra os vídeos numerados, e esse número é o `v` no projeto.

3. **Olhar tudo de uma vez:** `/momentos.html` gera uma folha com o rosto a cada 0,5 s de cada vídeo, com o segundo marcado.
   - Aqui se vê **o que cada vídeo é** (um aceno, uma risada…).
   - Aqui se vê **onde estão os momentos bons** (a piscadinha aos 3,5 s, a risadinha dos 6,4 aos 8,6 s).

4. **Escrever o roteiro no `projeto.json`:**
   - `recortes`: um por vídeo, com `nome` (`personagem-emocao`) e `rosto`, a altura do centro do rosto no vídeo original. Comece com ~30% da altura e ajuste pela prévia.
   - `trechos`: os momentos curtos (1 a 3 s) com `de` e `ate`. **Um vídeo de 10 s rende vários trechos**, e é isso que faz o personagem não repetir o mesmo gesto igual sempre.

5. **Prévia da câmera que segue:** `/camera.html?modo=previa` (ou `&so=nome1,nome2`).
   - **Câmera fechada no rosto quando parado e aberta no gesto:** foi a pedida do Erling, "como as webcams que seguem a gente". A câmera mede o movimento a cada 0,1 s, abre quando há ação, puxa o centro para onde a ação está e suaviza como um cameraman, antecipando o gesto.
   - **Todo recorte começa e termina no mesmo enquadramento do rosto.** É isso que deixa a troca entre animações sem pulo.
   - **Se o rosto ficou baixo ou alto, ajustar `rosto`.** Para abrir ou fechar mais, ajustar `base` (0 = colada, 1 = toda aberta) e `perto`.

6. **Gravar**, com a aba **na frente** e o navegador visível. Aba em segundo plano grava travado.
   - `/camera.html?modo=gravar` grava os recortes inteiros e a foto parada (`.jpg`).
   - `/camera.html?modo=trechos` grava os trechos curtos.
   - Tudo cai em `<pasta-dos-videos>/saida`.

7. **Escolher e publicar:**
   - copiar os `.mp4` aprovados e a foto para `src/web/avatares/`;
   - registrar o personagem em `src/config/avatares.js`: para **cada emoção, uma lista** de vídeos (os originais e os trechos). A janela sorteia um da lista;
   - todas as emoções de `EXPRESSOES` (`services/decision.js`) mais `pensando` e `escrevendo` precisam ter pelo menos um vídeo. Se faltar algum gesto, use o mais parecido (ex.: o Dave tímido = o sorriso calmo dele);
   - **nunca apagar os trechos que já existem**: momento novo **soma** à lista.

8. **Ligar no negócio:** no JSON do cliente, `"web": { "avatar": "<personagem>" }`. Reiniciar o motor, porque a configuração é lida na partida.

9. **Testar:** `npm test` (o teste confere que todo personagem tem vídeo para cada situação e que os arquivos existem). Depois, olhar no navegador com `?teste-rosto`.

### Tamanhos de referência

- Círculo gravado em **240×240**, 600 kbps: ~100 a 300 KB por vídeo.
- Um personagem completo (~20 vídeos) ocupa ~2,5 MB. O navegador baixa o que precisa aos poucos.
