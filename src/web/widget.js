/*
 * Widget do BotAí: uma linha no site do cliente.
 *   <script src="https://SEU-MOTOR/widget.js" data-bot="ID-DO-BOT" data-cor="#0A7C8C" async></script>
 * Opcionais: data-lado="esquerda", data-cor-icone="#ffffff",
 *            data-tema="vidro" (vidro escuro translúcido que embaça o site por trás) ou "claro".
 * Cria o balão no canto da tela e abre o chat num iframe (isolado do site).
 */
(function () {
    var script = document.currentScript;
    if (!script || window.__botaiWidget) return;
    window.__botaiWidget = true;

    var bot = script.getAttribute("data-bot");
    if (!bot) return console.warn("BotAí: falta data-bot no <script>");
    var cor = /^#[0-9a-f]{3,8}$/i.test(script.getAttribute("data-cor") || "") ? script.getAttribute("data-cor") : "#0A7C8C";
    var corIcone = /^#[0-9a-f]{3,8}$/i.test(script.getAttribute("data-cor-icone") || "") ? script.getAttribute("data-cor-icone") : textoSobre(cor);
    var tema = script.getAttribute("data-tema") === "vidro" ? "vidro" : script.getAttribute("data-tema") === "claro" ? "claro" : "";
    var vidro = tema === "vidro";
    var lado = script.getAttribute("data-lado") === "esquerda" ? "left" : "right";
    var origem = new URL(script.src).origin;

    // ícone legível em cima da cor: escuro em cor clara (ex.: ciano), branco em cor escura
    function textoSobre(hex) {
        var h = hex.replace("#", "");
        if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
        var n = parseInt(h.slice(0, 6), 16);
        var c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(function (v) {
            v /= 255;
            return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] > 0.4 ? "#020812" : "#ffffff";
    }

    // cor com transparência para o brilho e o pulso (aceita #rgb e #rrggbb)
    function rgba(hex, a) {
        var h = hex.replace("#", "");
        if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
        var n = parseInt(h.slice(0, 6), 16);
        return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
    }

    var css =
        ".botai-btn{position:fixed;bottom:calc(30px*var(--botai-fb,1));" + lado + ":calc(30px*var(--botai-fb,1));width:calc(64px*var(--botai-fb,1));height:calc(64px*var(--botai-fb,1));border-radius:50%;border:0;padding:0;" +
        "display:grid;place-items:center;background:" + cor + ";color:" + corIcone + ";cursor:pointer;z-index:2147483646;" +
        "box-shadow:0 10px 40px " + rgba(cor, 0.45) + ",0 2px 8px rgba(0,0,0,.18);transition:transform .3s cubic-bezier(.2,.8,.2,1)}" +
        ".botai-btn:hover{transform:scale(1.1)}.botai-btn:active{transform:scale(.95)}" +
        ".botai-btn:focus-visible{outline:2px solid " + cor + ";outline-offset:4px}" +
        ".botai-btn svg{position:relative;width:calc(32px*var(--botai-fb,1));height:calc(32px*var(--botai-fb,1));transition:transform .3s,opacity .2s}" +
        ".botai-pulso{position:absolute;inset:0;border-radius:50%;background:" + rgba(cor, 0.4) + ";animation:botai-ping 2.6s cubic-bezier(0,0,.2,1) infinite}" +
        "@keyframes botai-ping{75%,100%{transform:scale(1.6);opacity:0}}" +
        "@media (prefers-reduced-motion:reduce){.botai-pulso{display:none}.botai-btn,.botai-box{transition:none}}" +
        ".botai-btn.aberto .botai-pulso{display:none}" +
        ".botai-box{position:fixed;bottom:calc(122px*var(--botai-fb,1));" + lado + ":calc(30px*var(--botai-fb,1));width:min(calc(380px*var(--botai-f,1)),calc(100vw - 24px));height:min(calc(600px*var(--botai-f,1)),calc(100vh - 150px*var(--botai-fb,1)));" +
        "border-radius:24px;overflow:hidden;z-index:2147483647;background:#fff;box-shadow:0 24px 80px rgba(2,8,18,.35);" +
        "transform-origin:bottom " + lado + ";opacity:0;transform:translateY(16px) scale(.95);pointer-events:none;" +
        "transition:opacity .3s ease-out,transform .3s ease-out;visibility:hidden}" +
        ".botai-box.aberto{opacity:1;transform:none;pointer-events:auto;visibility:visible}" +
        ".botai-box iframe{width:100%;height:100%;border:0;display:block;background:transparent}" +
        // vidro: o balão é translúcido e embaça o site por trás (o chat lá dentro tem fundo transparente)
        ".botai-box.vidro{background:rgba(6,26,43,.22);-webkit-backdrop-filter:blur(22px) saturate(160%);backdrop-filter:blur(22px) saturate(160%);" +
        "border:1px solid " + rgba(cor, 0.3) + ";box-shadow:0 24px 80px rgba(2,8,18,.55),inset 0 1px 0 rgba(255,255,255,.14)}" +
        // rostinho do agente no balão fechado (quando o bot tem rosto): foto redonda, acena quando o mouse passa
        ".botai-cara{position:absolute;inset:3px;border-radius:50%;overflow:hidden;background:#061a2b}" +
        ".botai-cara img,.botai-cara video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}" +
        ".botai-cara video{opacity:0;transition:opacity .28s ease}.botai-cara video.ativo{opacity:1}" +
        ".botai-btn.com-cara{width:calc(72px*var(--botai-fb,1));height:calc(72px*var(--botai-fb,1))}" +
        // com rosto, o vidro começa 46px abaixo do topo da caixa: o círculo do rosto sai pela borda de cima
        ".botai-box.com-rosto{background:transparent;border:0;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none;overflow:visible;" +
        "height:min(calc(646px*var(--botai-f,1)),calc(100vh - 150px*var(--botai-fb,1)))}" +
        ".botai-box.com-rosto::before{content:'';position:absolute;inset:calc(46px*var(--botai-f,1)) 0 0;border-radius:24px;pointer-events:none;background:#fff;box-shadow:0 24px 80px rgba(2,8,18,.35)}" +
        ".botai-box.vidro.com-rosto::before{background:rgba(6,26,43,.22);-webkit-backdrop-filter:blur(22px) saturate(160%);backdrop-filter:blur(22px) saturate(160%);" +
        "border:1px solid " + rgba(cor, 0.3) + ";box-shadow:0 24px 80px rgba(2,8,18,.55),inset 0 1px 0 rgba(255,255,255,.14)}" +
        ".botai-box.com-rosto iframe{position:relative}" +
        "@media (max-width:480px){.botai-box,.botai-box.com-rosto{left:0;right:0;bottom:0;width:100%;height:100%;border-radius:0}" +
        ".botai-box.com-rosto::before{border-radius:24px 24px 0 0}" +
        ".botai-btn.aberto{display:none}}";
    var style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);

    // ícone: balão de conversa com uma onda dentro (o mesmo traço do site da T.I.Sunami)
    var ICONE_CHAT =
        '<svg viewBox="0 0 32 32" fill="none" aria-hidden="true">' +
        '<path d="M6 8.5A3.5 3.5 0 0 1 9.5 5h13A3.5 3.5 0 0 1 26 8.5v9a3.5 3.5 0 0 1-3.5 3.5H14l-6 5v-5.2A3.5 3.5 0 0 1 6 17.5z" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>' +
        '<path d="M10 14c1.5-1.6 3-1.6 4.5 0s3 1.6 4.5 0 2-1.2 3 0" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
    var ICONE_FECHAR =
        '<svg viewBox="0 0 32 32" fill="none" aria-hidden="true">' +
        '<path d="M10 10l12 12M22 10 10 22" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';

    var box = document.createElement("div");
    box.className = "botai-box" + (vidro ? " vidro" : "");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Chat de atendimento");
    var iframe = null;

    var btn = document.createElement("button");
    btn.className = "botai-btn";
    btn.type = "button";
    btn.setAttribute("aria-label", "Abrir o chat");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = '<span class="botai-pulso"></span>' + ICONE_CHAT;

    // ROSTINHO: se o bot tem personagem, a foto dele substitui o ícone do balão fechado
    var cara = null;
    function iconeFechado() {
        return '<span class="botai-pulso"></span>' + (cara ? "" : ICONE_CHAT);
    }
    fetch(origem + "/avatar/" + encodeURIComponent(bot))
        .then(function (r) {
            return r.ok ? r.json() : null;
        })
        .then(function (a) {
            if (!a || !a.foto) return;
            cara = document.createElement("span");
            cara.className = "botai-cara";
            var img = document.createElement("img");
            img.alt = "";
            img.src = origem + a.foto;
            cara.appendChild(img);
            var calmo = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
            if (a.oi && !calmo) {
                // SEM TRANCO (regra de todo rosto do BotAí, ver docs/ROSTOS-ANIMADOS.md):
                // o aceno já vem carregado, nunca recomeça no meio e some esmaecendo
                // um pouco ANTES do último quadro (nada de imagem congelada)
                var v = document.createElement("video");
                v.muted = true;
                v.playsInline = true;
                v.preload = "auto";
                v.src = origem + a.oi;
                var tocando = false;
                var sumindo = false;
                var some = function () {
                    if (sumindo) return; // uma vez só por aceno
                    sumindo = true;
                    v.classList.remove("ativo");
                    setTimeout(function () {
                        v.pause();
                        sumindo = false;
                        tocando = false;
                    }, 320);
                };
                v.ontimeupdate = function () {
                    if (tocando && v.duration && v.duration - v.currentTime < 0.45) some();
                };
                v.onended = some;
                cara.appendChild(v);
                var acena = function () {
                    // já está acenando (ou ainda esmaecendo): deixa terminar, não recomeça
                    if (tocando || box.classList.contains("aberto")) return;
                    tocando = true;
                    v.currentTime = 0;
                    v.play().then(function () {
                        v.classList.add("ativo");
                    }).catch(function () {
                        tocando = false;
                    });
                };
                btn.addEventListener("mouseenter", acena);
                // um aceno de convite uns segundos depois que a página abre
                setTimeout(acena, 4000);
            }
            btn.classList.add("com-cara");
            box.classList.add("com-rosto");
            if (!box.classList.contains("aberto")) {
                btn.innerHTML = iconeFechado();
                btn.appendChild(cara);
            }
        })
        .catch(function () {});

    // tela cheia (celular): o balão some, então o chat mostra o próprio "X"; no computador o balão já é o "X"
    var telaPequena = window.matchMedia ? matchMedia("(max-width:480px)") : null;

    /*
     * TAMANHO QUE ACOMPANHA A TELA: em monitor grande o BALÃO cresce um pouco
     * (para não sumir no cantinho); a JANELA do chat fica sempre no tamanho
     * normal (decisão do Erling em 03/12/2026: ampliada fica desproporcional).
     *   fb = escala do balão (pela largura da tela; até 1600px = 1, no máximo 1,12)
     *   f  = escala da janela: fica em 1. O mecanismo continua pronto (o chat do
     *        iframe aceita a escala) caso um dia algum cliente precise.
     */
    var escala = 1;
    function mede() {
        var w = window.innerWidth;
        var fb = w <= 480 ? 1 : Math.max(1, Math.min(1.12, w / 1600));
        var f = 1;
        fb = Math.round(fb * 100) / 100;
        f = Math.round(f * 100) / 100;
        [btn, box].forEach(function (el) {
            el.style.setProperty("--botai-fb", fb);
            el.style.setProperty("--botai-f", f);
        });
        if (f !== escala) {
            escala = f;
            avisaTela();
        }
    }
    var medindo = false;
    window.addEventListener("resize", function () {
        if (medindo) return;
        medindo = true;
        requestAnimationFrame(function () {
            medindo = false;
            mede();
        });
    });

    function avisaTela() {
        if (iframe && iframe.contentWindow) iframe.contentWindow.postMessage({ botai: "tela", cheia: !!(telaPequena && telaPequena.matches), escala: escala }, origem);
    }
    if (telaPequena && telaPequena.addEventListener) telaPequena.addEventListener("change", avisaTela);
    mede();

    function alterna(abrir) {
        // o iframe só carrega na primeira abertura: não pesa no site do cliente
        if (abrir && !iframe) {
            iframe = document.createElement("iframe");
            iframe.src = origem + "/chat/" + encodeURIComponent(bot) + "?widget=1&cor=" + encodeURIComponent(cor) + (tema ? "&tema=" + tema : "");
            iframe.setAttribute("allowtransparency", "true");
            // o navegador pinta o iframe OPACO quando o color-scheme do site (ex.: dark)
            // difere do da página do chat (normal); igualando, o vidro fica transparente
            iframe.style.colorScheme = "normal";
            iframe.title = "Chat de atendimento";
            iframe.addEventListener("load", avisaTela);
            box.appendChild(iframe);
        }
        avisaTela();
        box.classList.toggle("aberto", abrir);
        btn.classList.toggle("aberto", abrir);
        btn.innerHTML = abrir ? ICONE_FECHAR : iconeFechado();
        if (!abrir && cara) btn.appendChild(cara);
        btn.setAttribute("aria-label", abrir ? "Fechar o chat" : "Abrir o chat");
        btn.setAttribute("aria-expanded", String(abrir));
    }

    btn.addEventListener("click", function () {
        alterna(!box.classList.contains("aberto"));
    });
    // o "X" dentro do chat (importante no celular, onde o balão some) pede para fechar
    window.addEventListener("message", function (e) {
        if (e.origin !== origem) return;
        if (e.data === "botai:fechar") alterna(false);
        // link tocado dentro do chat: mesmo site → vai na MESMA aba (no celular, aba nova é bloqueada)
        if (e.data && e.data.botai === "ir" && typeof e.data.href === "string") vaiPara(e.data.href);
    });

    function vaiPara(href) {
        var url;
        try {
            url = new URL(href, location.href);
        } catch (erro) {
            return;
        }
        if (url.protocol !== "https:" && url.protocol !== "http:") return;
        var semWww = function (h) { return h.replace(/^www\./, ""); };
        if (semWww(url.hostname) !== semWww(location.hostname)) {
            window.open(url.href, "_blank", "noopener");
            return;
        }
        alterna(false);
        // mesmo site: usa o endereço da página atual (com ou sem www) para não recarregar à toa
        var destino = url.pathname + url.search + url.hash;
        if (url.pathname === location.pathname && url.search === location.search && url.hash) {
            location.hash = url.hash; // mesma página: só rola até a seção (ex.: #criar)
        } else {
            location.assign(location.origin + destino);
        }
    }

    /*
     * TECLADO DO CELULAR: quando o cliente toca para escrever, o teclado sobe e o
     * navegador empurra a página para cima — o rosto sumia lá no alto. Aqui a janela
     * do chat passa a ocupar SÓ a área que sobra visível acima do teclado (visualViewport):
     * o rosto e o nome ficam no topo, o campo de escrever logo acima do teclado.
     */
    var vv = window.visualViewport;
    var ajustando = false;
    function enquadra() {
        ajustando = false;
        var celular = telaPequena && telaPequena.matches;
        if (!vv || !celular || !box.classList.contains("aberto")) {
            box.style.top = box.style.height = box.style.bottom = "";
            return;
        }
        box.style.top = Math.round(vv.offsetTop) + "px";
        box.style.bottom = "auto";
        box.style.height = Math.round(vv.height) + "px";
    }
    function pedeEnquadrar() {
        if (ajustando) return;
        ajustando = true;
        requestAnimationFrame(enquadra);
    }
    if (vv) {
        vv.addEventListener("resize", pedeEnquadrar);
        vv.addEventListener("scroll", pedeEnquadrar);
    }
    if (telaPequena && telaPequena.addEventListener) telaPequena.addEventListener("change", pedeEnquadrar);
    btn.addEventListener("click", pedeEnquadrar);
    window.addEventListener("message", function (e) {
        if (e.origin === origem && e.data === "botai:fechar") pedeEnquadrar();
    });

    document.body.appendChild(box);
    document.body.appendChild(btn);
})();
