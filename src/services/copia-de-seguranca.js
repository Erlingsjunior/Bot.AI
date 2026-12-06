import fs from "fs/promises";
import path from "path";

/**
 * Cópia de segurança diária do banco (data/db.json).
 * Uma cópia por dia em data/copias/db-AAAA-MM-DD.json; guarda as últimas MANTER.
 * Se o db.json estragar, é só copiar a do dia anterior de volta.
 */
const FUSO = "America/Sao_Paulo";
const diaDe = (quando) => new Date(quando).toLocaleDateString("sv-SE", { timeZone: FUSO }); // AAAA-MM-DD
const NOME = /^db-\d{4}-\d{2}-\d{2}\.json$/;

/**
 * Faz a cópia de hoje (se ainda não existe) e apaga as mais antigas.
 * @returns {Promise<string|null>} caminho da cópia criada, ou null se já havia / não há banco
 */
export async function fazerCopiaDoDia({ arquivo, pasta, agora = new Date(), manter = 14 }) {
    const destino = path.join(pasta, `db-${diaDe(agora)}.json`);
    let criada = null;
    try {
        await fs.access(destino);
    } catch {
        let conteudo;
        try {
            conteudo = await fs.readFile(arquivo, "utf8");
        } catch (e) {
            if (e.code === "ENOENT") return null; // motor novo, ainda sem banco
            throw e;
        }
        JSON.parse(conteudo); // nunca guarda como "boa" uma cópia de banco estragado
        await fs.mkdir(pasta, { recursive: true });
        await fs.writeFile(`${destino}.tmp`, conteudo);
        await fs.rename(`${destino}.tmp`, destino);
        criada = destino;
    }
    const copias = (await fs.readdir(pasta)).filter((n) => NOME.test(n)).sort();
    for (const velha of copias.slice(0, Math.max(0, copias.length - manter))) {
        await fs.unlink(path.join(pasta, velha)).catch(() => {});
    }
    return criada;
}

/** Faz a cópia ao ligar e confere de hora em hora (vira o dia → nova cópia) */
export function agendarCopiaDiaria({ arquivo, pasta, manter }) {
    const tique = () =>
        fazerCopiaDoDia({ arquivo, pasta, manter })
            .then((c) => c && console.log(`💾 Cópia de segurança: ${c}`))
            .catch((e) => console.error("❌ cópia de segurança:", e.message));
    tique();
    const t = setInterval(tique, 60 * 60 * 1000);
    t.unref?.();
    return t;
}
