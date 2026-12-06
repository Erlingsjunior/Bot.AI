/**
 * FONTES DA COLHEITA: blogs, fóruns e comunidades com dicas de Microsoft 365 e
 * Copilot. O script de colheita lê o FEED (RSS) de cada uma de tempos em tempos,
 * aprende as dicas práticas e as reescreve como receitas NOSSAS, em português.
 * O texto original nunca é guardado: só a ideia, com nossas palavras, e o link
 * de origem (interno, para conferência).
 *
 * Regras de boa vizinhança (o script confere sozinho antes de ler cada site):
 *   - robots.txt: se o site proíbe o caminho, ou proíbe robôs de IA, ou diz
 *     "ai-input=no"/"ai-train=no" (Content-Signal), o site fica de fora;
 *   - YouTube (transcrições) e Reddit: fora (termos de uso proíbem robôs);
 *   - uma página por segundo por site, no máximo.
 *
 * Conferidas em 2026-12-04 (feed respondendo e com itens). Ficaram de fora por
 * pedirem para IA não usar o conteúdo: tomriha.com, chandoo.org, sharepointdiary.com,
 * canaltech.com.br, olhardigital.com.br. Em português há pouca coisa aberta: o grosso
 * vem do inglês e vira receita em português na colheita.
 *
 * Fóruns: o feed traz só a pergunta; cada conversa tem seu próprio feed com todas as
 * respostas (rss/message?board.id=...&message.id=<número #M do link>).
 *
 * filtro: só itens cujo título/resumo batem com estes termos (sites de assunto geral).
 */
const FILTRO_M365 =
    /copilot|microsoft 365|office 365|\bm365\b|excel|planilha|\bword\b|powerpoint|outlook|teams|onedrive|sharepoint|planner|\bloop\b|power automate|forms|to do|agente/i;

export const FONTES_COLHEITA = [
    // ── inglês: oficiais (blogs e comunidade) ─────────────────────────────
    { id: "m365-blog", nome: "Microsoft 365 Blog", idioma: "en", tipo: "blog", feed: "https://www.microsoft.com/en-us/microsoft-365/blog/feed/" },
    { id: "power-automate-blog", nome: "Power Automate Blog", idioma: "en", tipo: "blog", feed: "https://www.microsoft.com/en-us/power-platform/blog/power-automate/feed/" },
    { id: "copilot-studio-blog", nome: "Copilot Studio Blog", idioma: "en", tipo: "blog", feed: "https://www.microsoft.com/en-us/microsoft-copilot/blog/copilot-studio/feed/" },
    { id: "tc-excel", nome: "Tech Community — Excel Blog", idioma: "en", tipo: "blog", feed: "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=ExcelBlog" },
    { id: "tc-teams", nome: "Tech Community — Teams Blog", idioma: "en", tipo: "blog", feed: "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=MicrosoftTeamsBlog" },
    { id: "tc-planner", nome: "Tech Community — Planner Blog", idioma: "en", tipo: "blog", feed: "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=PlannerBlog" },
    { id: "tc-insider", nome: "Tech Community — Microsoft 365 Insider", idioma: "en", tipo: "blog", feed: "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=Microsoft365InsiderBlog" },
    // ── inglês: fóruns (pergunta + respostas de cada conversa; perguntas vão para o compêndio) ──
    { id: "forum-copilot", nome: "Tech Community — fórum Microsoft 365 Copilot", idioma: "en", tipo: "forum", board: "Microsoft365Copilot", feed: "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=Microsoft365Copilot" },
    { id: "forum-excel", nome: "Tech Community — fórum Excel", idioma: "en", tipo: "forum", board: "ExcelGeneral", feed: "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=ExcelGeneral" },
    { id: "forum-teams", nome: "Tech Community — fórum Teams", idioma: "en", tipo: "forum", board: "MicrosoftTeams", feed: "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=MicrosoftTeams" },
    { id: "forum-outlook", nome: "Tech Community — fórum Outlook", idioma: "en", tipo: "forum", board: "Outlook", feed: "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=Outlook" },
    { id: "forum-planner", nome: "Tech Community — fórum Planner", idioma: "en", tipo: "forum", board: "Planner", feed: "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=Planner" },
    { id: "forum-forms", nome: "Tech Community — fórum Forms", idioma: "en", tipo: "forum", board: "MicrosoftForms", feed: "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=MicrosoftForms" },
    { id: "forum-word", nome: "Tech Community — fórum Word", idioma: "en", tipo: "forum", board: "Word", feed: "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=Word" },
    { id: "forum-m365-apps", nome: "Tech Community — fórum Microsoft 365 Apps", idioma: "en", tipo: "forum", board: "Microsoft365Apps", feed: "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=Microsoft365Apps" },
    // ── inglês: especialistas (MVPs e comunidade) ─────────────────────────
    { id: "office365itpros", nome: "Office 365 for IT Pros", idioma: "en", tipo: "blog", feed: "https://office365itpros.com/feed/" },
    { id: "matthewdevaney", nome: "Matthew Devaney (Power Platform)", idioma: "en", tipo: "blog", feed: "https://www.matthewdevaney.com/feed/" },
    { id: "manueltgomes", nome: "Manuel T. Gomes (Power Automate)", idioma: "en", tipo: "blog", feed: "https://manueltgomes.com/feed/" },
    { id: "sharepointmaven", nome: "SharePoint Maven", idioma: "en", tipo: "blog", feed: "https://sharepointmaven.com/feed/" },
    // ── português ─────────────────────────────────────────────────────────
    { id: "microsoft-news-br", nome: "Microsoft News Brasil", idioma: "pt", tipo: "blog", feed: "https://news.microsoft.com/pt-br/feed/", filtro: FILTRO_M365 },
];

/** sites que nunca entram, mesmo que alguém acrescente à lista */
export const PROIBIDOS = /(^|\.)(youtube\.com|youtu\.be|reddit\.com|facebook\.com|instagram\.com|tiktok\.com|x\.com|twitter\.com|linkedin\.com)$/i;
