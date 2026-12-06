/**
 * FONTES DA BASE DE CONHECIMENTO DO ESPECIALISTA M365 + COPILOT
 *
 * Cada fonte diz de onde vem, em que idioma, e QUAL É A LICENÇA. Só entra na
 * base (ativa: true) o que tem licença aberta confirmada no repositório
 * público da Microsoft. O resto fica registrado aqui, desligado, até haver
 * autorização (ver docs/especialista-m365/fontes-e-licencas.md).
 *
 * Como o Microsoft Learn monta cada seção: um "sumário" (toc.json) com a lista
 * de páginas. O script baixa o sumário, filtra os galhos que interessam e lê
 * cada página na versão em português (se não houver, em inglês).
 */

export const LICENCAS = {
    "cc-by-4.0": {
        nome: "Creative Commons Atribuição 4.0 (CC BY 4.0)",
        pode: "usar, adaptar e usar comercialmente, dando crédito e link para a fonte",
        link: "https://creativecommons.org/licenses/by/4.0/deed.pt-br",
    },
    "termos-microsoft": {
        nome: "Termos de Uso da Microsoft (sem licença aberta)",
        pode: "apenas uso pessoal e não comercial; copiar para um produto pago precisa de autorização por escrito da Microsoft",
        link: "https://learn.microsoft.com/pt-br/legal/termsofuse",
    },
};

/**
 * @typedef {{
 *   id: string, nome: string, licenca: keyof typeof LICENCAS, ativa: boolean,
 *   prova: string, sumario?: string, base?: string,
 *   incluir?: RegExp[], excluir?: RegExp[], galhos?: string[], maxPaginas?: number,
 *   soLink?: boolean, obs?: string
 * }} Fonte
 */

/** @type {Fonte[]} */
export const FONTES = [
    // ── ATIVAS: licença aberta confirmada ────────────────────────────────
    {
        id: "power-automate",
        nome: "Documentação do Power Automate (Microsoft Learn)",
        licenca: "cc-by-4.0",
        ativa: true,
        prova: "https://github.com/MicrosoftDocs/power-automate-docs (LICENSE: CC BY 4.0; código: MIT)",
        sumario: "https://learn.microsoft.com/pt-br/power-automate/toc.json",
        base: "https://learn.microsoft.com/pt-br/power-automate/",
        // Uso do dia a dia: fluxos na nuvem, aprovações, modelos, Copilot e IA.
        // Fica de fora o que é de programador, administrador e robôs de desktop avançados.
        galhos: ["Visão Geral", "Introdução", "Fluxos da nuvem", "AI Builder", "Perguntas frequentes sobre Power Automate"],
        excluir: [/\/power-platform\/admin/, /developer|\/web-api|\/admin\//i],
        maxPaginas: 400,
    },
    {
        id: "copilot-extensibilidade",
        nome: "Extensibilidade do Microsoft 365 Copilot: agentes e conectores (Microsoft Learn)",
        licenca: "cc-by-4.0",
        ativa: true,
        prova: "https://github.com/MicrosoftDocs/m365copilot-docs (LICENSE: CC BY 4.0)",
        sumario: "https://learn.microsoft.com/pt-br/microsoft-365-copilot/extensibility/toc.json",
        base: "https://learn.microsoft.com/pt-br/microsoft-365-copilot/extensibility/",
        // Agentes do Copilot (criar, dar conhecimento, publicar). Referência de API fica de fora.
        excluir: [/\/api\//, /\/reference|work-iq\/(rest|mcp)|plugin-manifest|declarative-agent-manifest-|\/plugins\/|typespec/i],
        maxPaginas: 250,
    },

    // ── DESLIGADAS: sem licença aberta (Termos de Uso da Microsoft) ──────
    // O repositório de origem é privado (o nome termina em "-pr") e não há
    // cópia pública com CC BY. Ligar só com autorização (ver documento de fontes).
    {
        id: "copilot-m365",
        nome: "Microsoft 365 Copilot e Copilot Chat: uso, adoção e cenários (Microsoft Learn)",
        licenca: "termos-microsoft",
        ativa: false,
        prova: "página aponta para github.com/MicrosoftDocs/copilot-pr (privado); sem cópia pública CC BY",
        sumario: "https://learn.microsoft.com/pt-br/copilot/toc.json",
        base: "https://learn.microsoft.com/pt-br/copilot/",
        maxPaginas: 300,
    },
    {
        id: "copilot-studio",
        nome: "Documentação do Copilot Studio (Microsoft Learn)",
        licenca: "termos-microsoft",
        ativa: false,
        prova: "página aponta para github.com/MicrosoftDocs/businessapps-copilot-docs-pr (privado)",
        sumario: "https://learn.microsoft.com/pt-br/microsoft-copilot-studio/toc.json",
        base: "https://learn.microsoft.com/pt-br/microsoft-copilot-studio/",
        galhos: ["Overview", "Introdução", "Agents", "Workflows"],
        maxPaginas: 200,
    },
    {
        id: "teams",
        nome: "Microsoft Teams (Microsoft Learn; voltado a administradores)",
        licenca: "termos-microsoft",
        ativa: false,
        prova: "repositório OfficeDocs-SkypeForBusiness não é público em inglês/português",
        sumario: "https://learn.microsoft.com/pt-br/microsoftteams/toc.json",
        base: "https://learn.microsoft.com/pt-br/microsoftteams/",
        galhos: ["IA, Copilot e agentes no Teams", "Equipes, chats e canais", "Reuniões e Eventos"],
        maxPaginas: 200,
    },
    {
        id: "sharepoint-onedrive",
        nome: "SharePoint e OneDrive (Microsoft Learn; voltado a administradores)",
        licenca: "termos-microsoft",
        ativa: false,
        prova: "repositório OfficeDocs-SharePoint não é público",
        sumario: "https://learn.microsoft.com/pt-br/sharepoint/toc.json",
        base: "https://learn.microsoft.com/pt-br/sharepoint/",
        maxPaginas: 200,
    },
    {
        id: "treinamentos-copilot-por-area",
        nome: "Módulos de treinamento do Microsoft Learn: Copilot por área (RH, finanças, TI, vendas...)",
        licenca: "termos-microsoft",
        ativa: false,
        prova: "conteúdo de treinamento do Learn não tem repositório público; vale o Termo de Uso",
        obs: "Os mais úteis para a etapa 2: learn.dpu.work-smarter-copilot-hr, -finance, -it, copilot-office-applications, copilot-productivity-workflows, create-copilot-agent.",
    },

    // ── SÓ LINK: nunca copiar, só indicar o endereço ─────────────────────
    {
        id: "suporte-microsoft",
        nome: "Suporte da Microsoft (support.microsoft.com): ajuda de Word, Excel, PowerPoint, Outlook, Teams, OneDrive, Loop, Planner, To Do, Forms",
        licenca: "termos-microsoft",
        ativa: false,
        soLink: true,
        prova: "support.microsoft.com segue os Termos de Uso da Microsoft (todos os direitos reservados)",
    },
    {
        id: "adocao-microsoft",
        nome: "Microsoft Adoption (adoption.microsoft.com): biblioteca de cenários do Copilot e kits de adoção",
        licenca: "termos-microsoft",
        ativa: false,
        soLink: true,
        prova: "site de adoção da Microsoft; kits são para uso interno do cliente, não para revenda",
    },
    {
        id: "galeria-de-prompts",
        nome: "Galeria de prompts do Copilot (copilot.cloud.microsoft/prompts)",
        licenca: "termos-microsoft",
        ativa: false,
        soLink: true,
        prova: "serviço da Microsoft sob os Termos de Uso",
    },
];

export function fonte(id) {
    return FONTES.find((f) => f.id === id);
}
