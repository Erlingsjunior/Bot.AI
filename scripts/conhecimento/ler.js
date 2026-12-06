/**
 * LEITURA E PEDAÇOS
 *
 * - paginaDoLearn(html): tira do HTML de uma página do Microsoft Learn só o
 *   artigo (título, data e texto com os subtítulos), sem menus nem rodapé.
 * - htmlParaTexto(html): converte o miolo em texto simples, guardando os
 *   subtítulos como "## " e listas como "- ".
 * - dividir(pagina): corta o texto em pedaços de tamanho bom para a busca,
 *   cada um com título da página, seção e link (com âncora da seção).
 * - lerMarkdown(md): o mesmo para arquivos .md (para fontes que forem pasta).
 */

const ENTIDADES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", ndash: "–", mdash: "—", laquo: "«", raquo: "»" };
// letras acentuadas: &aacute; &ccedil; &otilde; ...
const ACENTOS = { acute: "́", grave: "̀", circ: "̂", tilde: "̃", uml: "̈", cedil: "̧" };

export function decodificar(texto) {
    return String(texto)
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
        .replace(/&([a-z]+);/gi, (m, n) => {
            if (ENTIDADES[n.toLowerCase()]) return ENTIDADES[n.toLowerCase()];
            const a = n.match(/^([a-z])(acute|grave|circ|tilde|uml|cedil)$/i);
            return a ? (a[1] + ACENTOS[a[2].toLowerCase()]).normalize("NFC") : m;
        });
}

function meta(html, nome) {
    const m = html.match(new RegExp(`<meta name="${nome}" content="([^"]*)"`));
    return m ? decodificar(m[1]) : "";
}

/** Miolo de uma página do Learn. Devolve null se não achar o artigo. */
export function paginaDoLearn(html, url) {
    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
    if (!h1) return null;
    const titulo = decodificar(h1[1].replace(/<[^>]+>/g, "")).trim();
    // O corpo começa no 1º <div class="content"> DEPOIS do título e vai até o rodapé de comentários.
    const depoisDoTitulo = html.indexOf("</h1>", h1.index);
    const inicio = html.indexOf('<div class="content">', depoisDoTitulo);
    if (inicio < 0) return null;
    const fins = ["<!-- feedback section -->", 'id="site-user-feedback-footer"', 'id="ms--additional-resources', "</main>"]
        .map((m) => html.indexOf(m, inicio))
        .filter((i) => i > 0);
    const corpo = html.slice(inicio, fins.length ? Math.min(...fins) : undefined);
    return {
        url,
        titulo,
        descricao: meta(html, "description"),
        atualizado: (meta(html, "updated_at") || meta(html, "ms.date")).slice(0, 10),
        idioma: meta(html, "locale") || (url.match(/learn\.microsoft\.com\/([a-z]{2}-[a-z]{2})\//) || [])[1] || "",
        texto: htmlParaTexto(corpo),
    };
}

/** HTML → texto com marcas leves ("## " subtítulo, "- " item de lista) */
export function htmlParaTexto(html) {
    let t = String(html)
        .replace(/<(script|style|noscript|svg|button|nav|form)[\s\S]*?<\/\1>/gi, " ")
        .replace(/<!--[\s\S]*?-->/g, " ")
        // imagens viram nada (o texto alternativo de captura de tela só atrapalha a busca)
        .replace(/<img[^>]*>/gi, " ")
        // tabela: cada linha vira "célula | célula | célula" numa linha só
        .replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_, linha) => {
            const celulas = [...linha.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) =>
                c[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
            );
            return `\n${celulas.join(" | ")}\n`;
        })
        // subtítulos guardam a âncora: ## Título {#ancora}
        .replace(/<h([2-4])([^>]*)>([\s\S]*?)<\/h\1>/gi, (_, n, attrs, txt) => {
            const id = (attrs.match(/\bid="([^"]*)"/) || [])[1];
            return `\n\n${"#".repeat(Number(n))} ${txt.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()}${id ? ` {#${id}}` : ""}\n\n`;
        })
        .replace(/<li[^>]*>/gi, "\n- ")
        .replace(/<\/(p|div|ul|ol|li|table|tr|blockquote|pre|h1|section)>/gi, "\n")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<(td|th)[^>]*>/gi, " | ")
        .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, "$1")
        .replace(/<[^>]+>/g, " ");
    t = decodificar(t)
        .replace(/[ \t ]+/g, " ")
        .replace(/ *\n */g, "\n")
        .replace(/\n- *\n/g, "\n") // itens vazios
        .replace(/\n{3,}/g, "\n\n");
    // Avisos padrão que não ensinam nada
    t = t.replace(/^(Observação|Note|Importante|Important|Dica|Tip)\s*$/gim, "");
    return t.trim();
}

/** Arquivo .md (com ou sem cabeçalho YAML) → { titulo, texto } */
export function lerMarkdown(md, url = "") {
    let texto = String(md);
    let titulo = "";
    const fm = texto.match(/^---\n([\s\S]*?)\n---\n/);
    if (fm) {
        titulo = (fm[1].match(/^title:\s*(.+)$/m) || [])[1]?.replace(/^["']|["']$/g, "") || "";
        texto = texto.slice(fm[0].length);
    }
    const h1 = texto.match(/^# (.+)$/m);
    if (h1) {
        titulo ||= h1[1].trim();
        texto = texto.replace(h1[0], "");
    }
    texto = texto
        .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // imagens
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links: fica o texto
        .replace(/^:::.*$/gm, "") // blocos especiais do Learn
        .replace(/^> \[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/gim, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    return { url, titulo, texto };
}

const ALVO = 900; // caracteres por pedaço (≈ 200-250 tokens): cabe bem no modelo de busca
const MAXIMO = 1400;
const MINIMO = 200;

function slug(t) {
    return t
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
}

/**
 * Divide uma página em pedaços. Cada pedaço sabe de que página e seção veio.
 * @param {{ url: string, titulo: string, texto: string, descricao?: string, atualizado?: string, idioma?: string }} pagina
 * @param {{ fonte?: string, licenca?: string }} [extra]
 */
export function dividir(pagina, extra = {}) {
    // 1) seções pelos subtítulos
    const secoes = [];
    let atual = { secao: "", ancora: "", linhas: [] };
    for (const linha of pagina.texto.split("\n")) {
        const h = linha.match(/^(#{2,4}) (.+?)(?: \{#([^}]+)\})?$/);
        if (h) {
            if (atual.linhas.join("").trim()) secoes.push(atual);
            const nivel = h[1].length;
            // subtítulo de nível 3/4 herda o nome da seção de cima ("Aprovações › Paralelas")
            const pai = nivel > 2 && atual.secao ? atual.secao.split(" › ")[0] : "";
            atual = { secao: pai ? `${pai} › ${h[2]}` : h[2], ancora: h[3] || slug(h[2]), linhas: [] };
        } else {
            atual.linhas.push(linha);
        }
    }
    if (atual.linhas.join("").trim()) secoes.push(atual);

    // 2) cada seção vira 1+ pedaços, cortando entre parágrafos
    const pedacos = [];
    for (const s of secoes) {
        const paragrafos = s.linhas.join("\n").split(/\n{2,}|\n(?=- )/).map((p) => p.trim()).filter(Boolean);
        let buf = "";
        const fecha = () => {
            if (buf.trim()) pedacos.push({ secao: s.secao, ancora: s.ancora, texto: buf.trim() });
            buf = "";
        };
        for (let p of paragrafos) {
            while (p.length > MAXIMO) {
                // parágrafo gigante (tabela): corta em frases
                const corte = p.lastIndexOf(". ", ALVO) > MINIMO ? p.lastIndexOf(". ", ALVO) + 1 : ALVO;
                if (buf) fecha();
                buf = p.slice(0, corte);
                fecha();
                p = p.slice(corte).trim();
            }
            if (buf && buf.length + p.length > ALVO) fecha();
            buf += (buf ? "\n" : "") + p;
        }
        fecha();
    }

    // 3) pedaço pequeno demais gruda no anterior da mesma seção
    const juntos = [];
    for (const p of pedacos) {
        const ant = juntos[juntos.length - 1];
        if (ant && p.texto.length < MINIMO && ant.secao === p.secao && ant.texto.length + p.texto.length < MAXIMO) {
            ant.texto += "\n" + p.texto;
        } else juntos.push({ ...p });
    }

    // sobra solta de poucas letras (um rótulo, uma barra) não ensina nada
    return juntos.filter((p) => p.texto.length >= 60).map((p, i) => ({
        id: `${pagina.url}#${i}`,
        fonte: extra.fonte || "",
        licenca: extra.licenca || "",
        titulo: pagina.titulo,
        secao: p.secao,
        url: p.ancora ? `${pagina.url}#${p.ancora}` : pagina.url,
        idioma: pagina.idioma || "",
        atualizado: pagina.atualizado || "",
        texto: p.texto,
    }));
}
