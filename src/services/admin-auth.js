import crypto from "crypto";

/**
 * Rotas internas (agenda, conversas, estatísticas, teste, PIX manual) só com a
 * chave de administrador. O motor fica público pelo túnel e esses dados são
 * pessoais (LGPD): sem ADMIN_KEY (mín. 16 caracteres) no .env, fica tudo fechado.
 */
export function chaveAdminOk(headers, esperada = process.env.ADMIN_KEY || "") {
    const recebida = String(headers?.["x-admin-key"] || "");
    if (esperada.length < 16 || recebida.length !== esperada.length) return false;
    return crypto.timingSafeEqual(Buffer.from(recebida), Buffer.from(esperada));
}

/** preHandler do Fastify: 401 quando a chave não confere. */
export async function exigeAdmin(request, reply) {
    if (!chaveAdminOk(request.headers)) return reply.code(401).send({ error: "não autorizado" });
}
