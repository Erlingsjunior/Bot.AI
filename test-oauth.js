import { GoogleCalendarService } from "./src/services/google-calendar.js";
import "dotenv/config";

async function testOAuth() {
    console.log("🚀 TESTE OAUTH2 GOOGLE CALENDAR");
    console.log("=".repeat(50));

    const calendar = new GoogleCalendarService();
    
    // 1. Gerar URL de Auth
    const clientId = "teste-oauth-123";
    const url = calendar.generateAuthUrl(clientId);
    
    console.log("\n🔗 1. URL Gerada:");
    console.log(url);
    
    if (!url.includes("client_id") || !url.includes("redirect_uri")) {
        console.error("❌ URL inválida!");
    } else {
        console.log("✅ URL válida");
    }

    // 2. Simular troca de token (mock)
    // Nota: Não podemos testar o fluxo real sem interação do browser, 
    // mas podemos validar se os métodos existem e não quebram.
    
    console.log("\n🔄 2. Métodos de Token:");
    if (typeof calendar.getTokens === 'function') {
        console.log("✅ Método getTokens existe");
    } else {
        console.error("❌ Método getTokens faltando");
    }

    console.log("\n🏁 Teste OAuth concluído (validação estática)");
}

testOAuth();
