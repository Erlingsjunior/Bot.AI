/**
 * COMPÊNDIO DE PERGUNTAS REAIS: toda dúvida que a colheita encontra em fóruns e
 * comunidades vira uma pergunta em português, geral e sem dados da pessoa.
 * Perguntas iguais (mesmo sentido) se juntam e somam "vezes": assim sabemos o que
 * as pessoas perguntam o tempo todo. Pergunta sem resposta que funcione fica
 * "aberta" — a colheita (--responder) pesquisa a solução nas fontes e, depois de
 * verificada, a receita fica ligada à pergunta.
 *
 * Fica em data/conhecimento/perguntas/compendio.json (fora do Git).
 */
import fs from "node:fs/promises";
import path from "node:path";

export const ARQ_COMPENDIO = path.join(process.cwd(), "data", "conhecimento", "perguntas", "compendio.json");
const MESMA_PERGUNTA = 0.92; // semelhança (e5) a partir da qual é a mesma dúvida

export class Compendio {
    constructor(itens = [], embedder = null) {
        this.itens = itens; // { id, pergunta, area, apps, tema, vezes, origens, receita, situacao, vistaEm, vetor? }
        this.embedder = embedder;
    }

    static async abrir(embedder, arquivo = ARQ_COMPENDIO) {
        const itens = JSON.parse(await fs.readFile(arquivo, "utf8").catch(() => "[]"));
        const c = new Compendio(itens, embedder);
        c.arquivo = arquivo;
        if (embedder && itens.length) {
            const vs = await embedder.perguntas(itens.map((i) => i.pergunta));
            itens.forEach((i, k) => Object.defineProperty(i, "vetor", { value: vs[k], enumerable: false, writable: true }));
        }
        return c;
    }

    /** Acrescenta (ou soma a uma igual). Devolve o item. */
    async anotar({ pergunta, area, apps = [], tema = "nenhum", origem = "", receita = null, hoje = new Date().toISOString().slice(0, 10) }) {
        let v = null;
        let igual = null;
        if (this.embedder) {
            [v] = await this.embedder.perguntas([pergunta]);
            let melhor = 0;
            for (const i of this.itens) {
                const s = i.vetor ? i.vetor.reduce((a, x, k) => a + x * v[k], 0) : 0;
                if (s > melhor) [melhor, igual] = [s, i];
            }
            if (melhor < MESMA_PERGUNTA) igual = null;
        } else {
            igual = this.itens.find((i) => i.pergunta.toLowerCase() === pergunta.toLowerCase()) || null;
        }
        if (igual) {
            igual.vezes++;
            igual.vistaEm = hoje;
            if (origem && !igual.origens.includes(origem)) igual.origens.push(origem);
            if (receita && !igual.receita) [igual.receita, igual.situacao] = [receita, "respondida"];
            return igual;
        }
        const item = {
            id: `P${String(this.itens.length + 1).padStart(5, "0")}`,
            pergunta,
            area,
            apps,
            tema,
            vezes: 1,
            origens: origem ? [origem] : [],
            receita,
            situacao: receita ? "respondida" : "aberta",
            vistaEm: hoje,
        };
        if (v) Object.defineProperty(item, "vetor", { value: v, enumerable: false, writable: true });
        this.itens.push(item);
        return item;
    }

    /** Perguntas abertas, das mais frequentes para as menos */
    abertas(n = 10) {
        return this.itens.filter((i) => i.situacao === "aberta").sort((a, b) => b.vezes - a.vezes || (a.vistaEm < b.vistaEm ? 1 : -1)).slice(0, n);
    }

    async salvar() {
        await fs.mkdir(path.dirname(this.arquivo || ARQ_COMPENDIO), { recursive: true });
        await fs.writeFile(this.arquivo || ARQ_COMPENDIO, JSON.stringify(this.itens, null, 2));
    }
}
