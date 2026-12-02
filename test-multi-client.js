import readline from "readline";
import "dotenv/config";
import axios from "axios";

// rotas de teste exigem a chave de administrador do .env
axios.defaults.headers.common["x-admin-key"] = process.env.ADMIN_KEY || "";

const API_URL = process.env.BOTAI_URL || "http://localhost:3001";

const CLIENTS = {
    1: {
        name: "Default (Sofia)",
        phone: "11999999999",
        description: "BotAi Demo - Atendimento geral",
    },
    2: {
        name: "Barbearia Estilo (Bruno)",
        phone: "11999998888",
        description: "Corte, barba, sobrancelha",
    },
    3: {
        name: "Dra. Ana Paula (Psicóloga)",
        phone: "11988887777",
        description: "Terapia individual e de casal",
    },
};

let currentClient = null;

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
});

console.log("\n🤖 BotAi - Teste Multi-Cliente");
console.log("=".repeat(60));
console.log("\nClientes disponíveis:");
Object.entries(CLIENTS).forEach(([key, client]) => {
    console.log(`\n${key}. ${client.name}`);
    console.log(`   📱 ${client.phone}`);
    console.log(`   ℹ️  ${client.description}`);
});
console.log("\n" + "=".repeat(60));

async function sendMessage(phone, message) {
    try {
        const response = await axios.post(`${API_URL}/api/message`, {
            phone,
            message,
        });
        return response.data;
    } catch (error) {
        console.error("❌ Erro:", error.message);
        if (error.response?.data) {
            console.error("Detalhes:", error.response.data);
        }
    }
}

async function clearConversation(phone) {
    try {
        await axios.delete(`${API_URL}/api/conversation/${phone}`);
        console.log("✅ Conversa resetada!\n");
    } catch (error) {
        console.error("❌ Erro ao limpar:", error.message);
    }
}

function showCommands() {
    console.log("\n📋 Comandos disponíveis:");
    console.log("  1, 2, 3    - Trocar de cliente");
    console.log("  limpar     - Resetar conversa atual");
    console.log("  sair       - Encerrar");
    console.log();
}

function selectClient() {
    console.log("\n🔄 Escolha um cliente (1, 2 ou 3):");

    rl.question("Cliente: ", async (choice) => {
        if (CLIENTS[choice]) {
            currentClient = CLIENTS[choice];
            console.log(`\n✅ Cliente selecionado: ${currentClient.name}`);
            console.log(`📱 Telefone: ${currentClient.phone}`);
            console.log(`\n💬 Comece a conversa:\n`);
            prompt();
        } else {
            console.log("❌ Cliente inválido. Escolha 1, 2 ou 3.");
            selectClient();
        }
    });
}

function prompt() {
    if (!currentClient) {
        selectClient();
        return;
    }

    rl.question(`[${currentClient.name}] Você: `, async (input) => {
        const message = input.trim();

        if (!message) {
            prompt();
            return;
        }

        // Comandos especiais
        if (message === "sair") {
            console.log("\n👋 Até logo!\n");
            rl.close();
            process.exit(0);
        }

        if (message === "limpar") {
            await clearConversation(currentClient.phone);
            prompt();
            return;
        }

        if (message === "1" || message === "2" || message === "3") {
            currentClient = null;
            selectClient();
            return;
        }

        if (message === "ajuda") {
            showCommands();
            prompt();
            return;
        }

        // Enviar mensagem
        await sendMessage(currentClient.phone, message);

        // Aguardar processamento
        setTimeout(() => {
            console.log();
            prompt();
        }, 1000);
    });
}

// Iniciar
console.log('\n💡 Digite "ajuda" para ver comandos\n');
selectClient();
