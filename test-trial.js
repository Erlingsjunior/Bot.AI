import { Database } from "./src/services/database.js";

async function testTrial() {
    console.log("🚀 TESTE TRIAL ENFORCEMENT");
    console.log("=".repeat(50));

    const db = new Database();
    await db.init();

    const clientId = "teste-trial-" + Date.now();
    const phone = "11999998888";

    // 1. Iniciar Trial
    console.log("\n🎁 1. Iniciando Trial...");
    const trial = await db.startTrial(clientId, phone);
    
    if (trial && trial.status === "active") {
        console.log("✅ Trial criado com sucesso");
    } else {
        console.error("❌ Falha ao criar trial");
    }

    // 2. Verificar Ativo
    console.log("\n✅ 2. Verificando se está ativo...");
    const isActive = db.isTrialActive(clientId);
    if (isActive) {
        console.log("✅ Trial está ativo (Correto)");
    } else {
        console.error("❌ Trial deveria estar ativo");
    }

    // 3. Simular Expiração (Hack para teste)
    console.log("\n⏳ 3. Simulando expiração...");
    const trialRef = db.data.trials.find(t => t.clientId === clientId);
    if (trialRef) {
        // Voltar data de expiração para ontem
        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        trialRef.expiresAt = yesterday.toISOString();
        await db.save();
        console.log("   Data de expiração alterada para o passado");
    }

    // 4. Verificar Expirado
    console.log("\n⛔ 4. Verificando se expirou...");
    const isActiveAfter = db.isTrialActive(clientId);
    if (!isActiveAfter) {
        console.log("✅ Trial expirado detectado (Correto)");
    } else {
        console.error("❌ Trial deveria estar expirado");
    }

    // 5. Converter
    console.log("\n💰 5. Convertendo para pago...");
    // Resetar status para active para testar conversão
    trialRef.status = "active";
    await db.save();
    
    const converted = await db.convertTrial(clientId);
    if (converted) {
        console.log("✅ Trial convertido com sucesso");
    } else {
        console.error("❌ Falha ao converter trial");
    }

    console.log("\n🏁 Teste Trial concluído");
}

testTrial();
