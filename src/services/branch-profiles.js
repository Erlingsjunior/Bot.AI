import fs from "fs";
import path from "path";

/**
 * Perfis de ramo: perguntas extras e modelos de planilha de cada tipo de negócio.
 * Ramo novo = arquivo novo em src/config/branch-profiles/ (sem mudar código).
 */

const DIR = path.join(process.cwd(), "src", "config", "branch-profiles");

export function normalize(text) {
    return String(text ?? "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .trim();
}

let cache = null;

export function loadProfiles() {
    if (cache) return cache;
    cache = {};
    for (const file of fs.readdirSync(DIR).filter((f) => f.endsWith(".json"))) {
        const profile = JSON.parse(fs.readFileSync(path.join(DIR, file), "utf8"));
        cache[profile.id] = profile;
    }
    if (!cache.generico) throw new Error("Perfil 'generico' é obrigatório");
    return cache;
}

export function getProfile(id) {
    return loadProfiles()[id] || loadProfiles().generico;
}

/**
 * Descobre o perfil pelo ramo informado ("Barbearia do Zé", "clínica odontológica"...).
 * Usa a palavra-chave mais longa que aparecer (mais específica vence).
 */
export function detectProfile(businessType) {
    const text = normalize(businessType);
    let best = null;
    for (const profile of Object.values(loadProfiles())) {
        for (const ramo of profile.ramos || []) {
            const key = normalize(ramo);
            if (key && new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(text)) {
                if (!best || key.length > best.len) best = { profile, len: key.length };
            }
        }
    }
    return best ? best.profile : loadProfiles().generico;
}
