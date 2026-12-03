import crypto from "crypto";

/**
 * MODELO DO E-MAIL e link de descadastro.
 * Todo e-mail sai com: remetente identificado, endereço físico/contato e
 * descadastro em um clique (exigência de Gmail/Yahoo/Outlook e boa prática LGPD).
 */

const esc = (s) =>
    String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

/** Remove o que é perigoso ou proibido em e-mail enviado (scripts, eventos, iframes, formulários) */
export function sanitizeHtml(html) {
    return String(html ?? "")
        .replace(/<script[\s\S]*?<\/script>/gi, "")
        .replace(/<(iframe|object|embed|form)[\s\S]*?<\/\1>/gi, "")
        .replace(/<(iframe|object|embed|form|input|button)[^>]*>/gi, "")
        .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
}

function footerHtml({ businessName, address, unsubscribeUrl }) {
    return `<tr><td style="padding:24px 32px;font-family:Arial,sans-serif;font-size:12px;line-height:18px;color:#6b7c85;text-align:center">
Você recebeu este e-mail porque é cliente ou se cadastrou em ${esc(businessName)}.<br>
${address ? `${esc(address)}<br>` : ""}
<a href="${esc(unsubscribeUrl)}" style="color:#6b7c85;text-decoration:underline">Não quero mais receber estes e-mails</a>
</td></tr>`;
}

/**
 * E-mail gerado pelo Dave: título, parágrafos e botão.
 * @param {{ businessName, title, paragraphs: string[], cta?: {text, url}, address?, unsubscribeUrl, color? }} m
 */
export function renderEmail(m) {
    const color = /^#[0-9a-f]{6}$/i.test(m.color || "") ? m.color : "#0f6f86";
    const paragraphs = (m.paragraphs || [])
        .map((p) => `<p style="margin:0 0 16px;font-family:Arial,sans-serif;font-size:16px;line-height:24px;color:#1d2b33">${esc(p)}</p>`)
        .join("");
    const button = m.cta?.url
        ? `<p style="margin:24px 0 8px;text-align:center"><a href="${esc(m.cta.url)}" style="display:inline-block;background:${color};color:#ffffff;font-family:Arial,sans-serif;font-size:16px;font-weight:bold;text-decoration:none;padding:14px 28px;border-radius:999px">${esc(m.cta.text || "Saiba mais")}</a></p>`
        : "";
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.title)}</title></head>
<body style="margin:0;background:#eef3f5"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f5"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:16px">
<tr><td style="padding:24px 32px 0;font-family:Arial,sans-serif;font-size:14px;font-weight:bold;letter-spacing:1px;color:${color};text-transform:uppercase">${esc(m.businessName)}</td></tr>
<tr><td style="padding:12px 32px 8px"><h1 style="margin:0 0 16px;font-family:Arial,sans-serif;font-size:26px;line-height:32px;color:#0b1a22">${esc(m.title)}</h1>${paragraphs}${button}</td></tr>
${footerHtml(m)}
</table></td></tr></table></body></html>`;
    const text = [m.title, "", ...(m.paragraphs || []), m.cta?.url ? `\n${m.cta.text || "Saiba mais"}: ${m.cta.url}` : "", "", `Não quer mais receber? ${m.unsubscribeUrl}`].join("\n");
    return { html, text };
}

/** E-mail pronto enviado pelo dono: limpa e garante o rodapé com descadastro */
export function prepareUploadedHtml(html, { businessName, address, unsubscribeUrl }) {
    let clean = sanitizeHtml(html);
    const footer = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${footerHtml({ businessName, address, unsubscribeUrl })}</table>`;
    clean = /<\/body>/i.test(clean) ? clean.replace(/<\/body>/i, `${footer}</body>`) : `${clean}${footer}`;
    const text = clean
        .replace(/<style[\s\S]*?<\/style>/gi, "")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/p>/gi, "\n\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    return { html: clean, text };
}

// ---------------------------------------------------------------- descadastro

const secret = () => process.env.UNSUBSCRIBE_SECRET || "dev-somente-local-troque-em-producao";

/** Token assinado: ninguém consegue descadastrar outra pessoa inventando um link */
export function unsubscribeToken(ownerId, email) {
    const payload = Buffer.from(JSON.stringify([ownerId, email])).toString("base64url");
    const sig = crypto.createHmac("sha256", secret()).update(payload).digest("base64url").slice(0, 22);
    return `${payload}.${sig}`;
}

export function readUnsubscribeToken(token) {
    const [payload, sig] = String(token || "").split(".");
    if (!payload || !sig) return null;
    const expected = crypto.createHmac("sha256", secret()).update(payload).digest("base64url").slice(0, 22);
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    try {
        const [ownerId, email] = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
        return { ownerId, email };
    } catch {
        return null;
    }
}

export function unsubscribeUrl(ownerId, email) {
    const base = (process.env.PUBLIC_URL || "http://localhost:3001").replace(/\/$/, "");
    return `${base}/u/${unsubscribeToken(ownerId, email)}`;
}
