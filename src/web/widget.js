/*
 * Widget do BotAí: uma linha no site do cliente.
 *   <script src="https://SEU-MOTOR/widget.js" data-bot="ID-DO-BOT" data-cor="#0A7C8C" async></script>
 * Opcionais: data-lado="esquerda", data-cor-icone="#ffffff".
 * Cria o balão no canto da tela e abre o chat num iframe (isolado do site).
 */
(function () {
    var script = document.currentScript;
    if (!script || window.__botaiWidget) return;
    window.__botaiWidget = true;

    var bot = script.getAttribute("data-bot");
    if (!bot) return console.warn("BotAí: falta data-bot no <script>");
    var cor = /^#[0-9a-f]{3,8}$/i.test(script.getAttribute("data-cor") || "") ? script.getAttribute("data-cor") : "#0A7C8C";
    var corIcone = /^#[0-9a-f]{3,8}$/i.test(script.getAttribute("data-cor-icone") || "") ? script.getAttribute("data-cor-icone") : "#ffffff";
    var lado = script.getAttribute("data-lado") === "esquerda" ? "left" : "right";
    var origem = new URL(script.src).origin;

    // cor com transparência para o brilho e o pulso (aceita #rgb e #rrggbb)
    function rgba(hex, a) {
        var h = hex.replace("#", "");
        if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
        var n = parseInt(h.slice(0, 6), 16);
        return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
    }

    var css =
        ".botai-btn{position:fixed;bottom:22px;" + lado + ":22px;width:64px;height:64px;border-radius:50%;border:0;padding:0;" +
        "display:grid;place-items:center;background:" + cor + ";color:" + corIcone + ";cursor:pointer;z-index:2147483646;" +
        "box-shadow:0 10px 40px " + rgba(cor, 0.45) + ",0 2px 8px rgba(0,0,0,.18);transition:transform .3s cubic-bezier(.2,.8,.2,1)}" +
        ".botai-btn:hover{transform:scale(1.1)}.botai-btn:active{transform:scale(.95)}" +
        ".botai-btn:focus-visible{outline:2px solid " + cor + ";outline-offset:4px}" +
        ".botai-btn svg{position:relative;width:32px;height:32px;transition:transform .3s,opacity .2s}" +
        ".botai-pulso{position:absolute;inset:0;border-radius:50%;background:" + rgba(cor, 0.4) + ";animation:botai-ping 2.6s cubic-bezier(0,0,.2,1) infinite}" +
        "@keyframes botai-ping{75%,100%{transform:scale(1.6);opacity:0}}" +
        "@media (prefers-reduced-motion:reduce){.botai-pulso{display:none}.botai-btn,.botai-box{transition:none}}" +
        ".botai-btn.aberto .botai-pulso{display:none}" +
        ".botai-box{position:fixed;bottom:100px;" + lado + ":22px;width:min(380px,calc(100vw - 24px));height:min(600px,calc(100vh - 130px));" +
        "border-radius:24px;overflow:hidden;z-index:2147483647;background:#fff;box-shadow:0 24px 80px rgba(2,8,18,.35);" +
        "transform-origin:bottom " + lado + ";opacity:0;transform:translateY(16px) scale(.95);pointer-events:none;" +
        "transition:opacity .3s ease-out,transform .3s ease-out;visibility:hidden}" +
        ".botai-box.aberto{opacity:1;transform:none;pointer-events:auto;visibility:visible}" +
        ".botai-box iframe{width:100%;height:100%;border:0;display:block}" +
        "@media (max-width:480px){.botai-box{left:0;right:0;bottom:0;width:100%;height:100%;border-radius:0}" +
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
    box.className = "botai-box";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Chat de atendimento");
    var iframe = null;

    var btn = document.createElement("button");
    btn.className = "botai-btn";
    btn.type = "button";
    btn.setAttribute("aria-label", "Abrir o chat");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = '<span class="botai-pulso"></span>' + ICONE_CHAT;

    function alterna(abrir) {
        // o iframe só carrega na primeira abertura: não pesa no site do cliente
        if (abrir && !iframe) {
            iframe = document.createElement("iframe");
            iframe.src = origem + "/chat/" + encodeURIComponent(bot) + "?widget=1&cor=" + encodeURIComponent(cor);
            iframe.title = "Chat de atendimento";
            box.appendChild(iframe);
        }
        box.classList.toggle("aberto", abrir);
        btn.classList.toggle("aberto", abrir);
        btn.innerHTML = abrir ? ICONE_FECHAR : '<span class="botai-pulso"></span>' + ICONE_CHAT;
        btn.setAttribute("aria-label", abrir ? "Fechar o chat" : "Abrir o chat");
        btn.setAttribute("aria-expanded", String(abrir));
    }

    btn.addEventListener("click", function () {
        alterna(!box.classList.contains("aberto"));
    });
    // o "X" dentro do chat (importante no celular, onde o balão some) pede para fechar
    window.addEventListener("message", function (e) {
        if (e.origin === origem && e.data === "botai:fechar") alterna(false);
    });

    document.body.appendChild(box);
    document.body.appendChild(btn);
})();
