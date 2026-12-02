// test-chat.js
import readline from "readline";
import "dotenv/config";
import axios from "axios";

// rotas de teste exigem a chave de administrador do .env
axios.defaults.headers.common["x-admin-key"] = process.env.ADMIN_KEY || "";

const API_URL = process.env.BOTAI_URL || "http://localhost:3001";
let PHONE = "11995682825"; // Default (Dave)

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
});

console.log("\n🤖 BotAi - Chat de Teste");
console.log("=".repeat(50));

let lastMessageCount = 0;

async function sendMessage(message) {
    try {
        const response = await axios.post(`${API_URL}/api/message`, {
            phone: PHONE,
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

async function getNewMessages() {
    try {
        const response = await axios.get(`${API_URL}/api/conversation/${PHONE}`);
        const messages = response.data.messages;
        
        if (messages.length > lastMessageCount) {
            const newMessages = messages.slice(lastMessageCount);
            newMessages.forEach(msg => {
                if (msg.role === 'assistant') {
                    console.log(`\n🤖 BotAI:`);
                    console.log(`${msg.content}\n`);
                }
            });
            lastMessageCount = messages.length;
        }
    } catch (error) {
        // Ignora erros de leitura de conversa
    }
}

async function clearConversation() {
    try {
        await axios.delete(`${API_URL}/api/conversation/${PHONE}`);
        lastMessageCount = 0;
        console.log("✅ Conversa resetada!\n");
    } catch (error) {
        console.error("❌ Erro ao limpar:", error.message);
    }
}

function prompt() {
    rl.question("Você: ", async (input) => {
        const message = input.trim();

        if (!message) {
            prompt();
            return;
        }

        if (message.toLowerCase() === "sair") {
            console.log("\n👋 Até logo!\n");
            rl.close();
            process.exit(0);
        }

        if (message.toLowerCase() === "limpar") {
            await clearConversation();
            prompt();
            return;
        }

        await sendMessage(message);

        // Assim que a API volta, a mensagem do bot já deve estar lá
        await getNewMessages();
        
        prompt();
    });
}

// Iniciar perguntando o ID
rl.question(`Client ID (Enter para Dave: ${PHONE}): `, async (answer) => {
    if (answer.trim()) {
        PHONE = answer.trim();
    }
    console.log(`\n💬 Iniciando chat com ID: ${PHONE}`);
    console.log('Digite "sair" para encerrar');
    console.log('Digite "limpar" para resetar conversa');
    console.log("=".repeat(50) + "\n");

    // Buscar contagem atual para não cuspir o histórico antigo inteiro na tela
    try {
        const response = await axios.get(`${API_URL}/api/conversation/${PHONE}`);
        lastMessageCount = response.data.messages.length;
    } catch (e) {
        lastMessageCount = 0;
    }

    prompt();
});
