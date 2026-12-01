import fs from 'fs/promises';
import path from 'path';

/**
 * Mapeamento de telefone para cliente
 * Cada número de WhatsApp mapeia para uma config específica
 */

// Telefone → ID do cliente (nome do arquivo JSON sem a extensão)
export const CLIENT_MAP = {
    // Número Oficial do BotAI (Bot de Onboarding)
    11995682825: "botai-onboarding",
    5511995682825: "botai-onboarding"
};

/**
 * Carrega todos os clientes da pasta dinamicamente.
 * Lê cada JSON e mapeia o 'business.phone' para o nome do arquivo.
 */
export async function loadClients() {
    try {
        const clientsDir = path.join(process.cwd(), 'src', 'config', 'clients');
        const files = await fs.readdir(clientsDir);
        
        console.log(`\n📂 Carregando clientes da pasta: ${clientsDir}`);
        
        let count = 0;
        for (const file of files) {
            if (file.endsWith('.json')) {
                const filePath = path.join(clientsDir, file);
                try {
                    const data = await fs.readFile(filePath, 'utf8');
                    const config = JSON.parse(data);
                    
                    const fileNameWithoutExt = file.replace('.json', '');
                    
                    // Se o cliente tem telefone no business.phone, usamos ele
                    if (config.business && config.business.phone) {
                        addClient(config.business.phone, fileNameWithoutExt, false); // false para não poluir log
                        count++;
                    } 
                    // Se não tiver, usamos o próprio ID do config (que pode ser o telefone)
                    else if (config.id && !isNaN(config.id)) {
                        addClient(config.id, fileNameWithoutExt, false);
                        count++;
                    }
                } catch (err) {
                    console.error(`❌ Erro ao ler config do cliente: ${file}`, err.message);
                }
            }
        }
        console.log(`✅ ${count} clientes mapeados com sucesso dinamicamente!\n`);
    } catch (error) {
        console.error("❌ Erro ao acessar pasta de clientes:", error.message);
    }
}

/**
 * Descobre qual cliente baseado no telefone
 * @param {string} phone - Telefone com ou sem formatação
 * @returns {string} - ID do cliente
 */
export function getClientId(phone) {
    // Limpar formatação (remove tudo que não é número)
    const cleanPhone = phone.replace(/\D/g, "");

    // Busca exata
    if (CLIENT_MAP[cleanPhone]) {
        return CLIENT_MAP[cleanPhone];
    }

    // Tenta sem código do país (55)
    const without55 = cleanPhone.replace(/^55/, "");
    if (CLIENT_MAP[without55]) {
        return CLIENT_MAP[without55];
    }

    // Tenta com código do país
    const with55 = "55" + cleanPhone;
    if (CLIENT_MAP[with55]) {
        return CLIENT_MAP[with55];
    }

    // Não encontrou = usa botai-onboarding (Dave) como padrão para todo número novo
    return "botai-onboarding";
}

/**
 * Lista todos os clientes mapeados
 * @returns {Array} - Lista de [telefone, clientId]
 */
export function listClients() {
    return Object.entries(CLIENT_MAP).map(([phone, clientId]) => ({
        phone,
        clientId,
    }));
}

/**
 * Adiciona novo mapeamento (em runtime)
 * @param {string} phone - Telefone
 * @param {string} clientId - ID do cliente
 * @param {boolean} log - Se deve logar a adição
 */
export function addClient(phone, clientId, log = true) {
    const cleanPhone = phone.replace(/\D/g, "");
    CLIENT_MAP[cleanPhone] = clientId;
    if (log) {
        console.log(`➕ Cliente adicionado: ${cleanPhone} → ${clientId}`);
    }
}
