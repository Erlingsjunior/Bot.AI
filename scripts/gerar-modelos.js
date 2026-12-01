/**
 * Gera os modelos de planilha (CSV) de cada ramo em modelos/.
 * O site vai oferecer esses arquivos para download no onboarding.
 *
 * Uso: node scripts/gerar-modelos.js
 */
import fs from "fs";
import path from "path";
import { loadProfiles } from "../src/services/branch-profiles.js";
import { buildTemplateCsv } from "../src/services/catalog.js";

const outDir = path.join(process.cwd(), "modelos");
fs.mkdirSync(outDir, { recursive: true });

let count = 0;
for (const profile of Object.values(loadProfiles())) {
    for (const [key, catalog] of Object.entries(profile.catalogos || {})) {
        const file = path.join(outDir, `${profile.id}-${key}.csv`);
        fs.writeFileSync(file, buildTemplateCsv(catalog));
        console.log(`📄 ${path.relative(process.cwd(), file)}  (${catalog.titulo})`);
        count++;
    }
}
console.log(`\n✅ ${count} modelos gerados em modelos/`);
