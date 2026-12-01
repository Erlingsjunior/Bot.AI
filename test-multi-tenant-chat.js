import { PromptBuilder } from "./src/config/prompt-builder.js";
import { getClientId, addClient } from "./src/config/client-mapper.js";
import "dotenv/config";

async function demonstrateMultiTenancy() {
    console.log("🚀 DEMONSTRAÇÃO DE PERSONALIZAÇÃO MULTI-TENANT");
    console.log("=".repeat(60));

    // 1. Configurar 2 clientes diferentes
    const clientA = "barbearia-estilo"; // Já existe
    const clientB = "consultorio-dra-ana"; // Vamos simular

    // Adicionar ao mapper (simulando que existem)
    addClient("11999991111", clientA);
    addClient("11999992222", clientB);

    // Criar builder
    const builder = new PromptBuilder();

    // --- CLIENTE A: BARBEARIA ---
    console.log(`\n💈 CARREGANDO CLIENTE A: ${clientA}`);
    await builder.loadClient(clientA);
    const configA = builder.getConfig();
    
    console.log(`   • Nome: ${configA.business.name}`);
    console.log(`   • Personalidade: ${configA.ai.personality}`);
    console.log(`   • Saudação: "${configA.ai.greeting}"`);
    
    // Gerar Prompt do Sistema (o que a IA vê)
    const promptA = builder.buildAgentPrompt();
    console.log(`   • Trecho do Prompt: "${promptA.split('\n').find(l => l.includes('Você é'))}"`);


    // --- CLIENTE B: CONSULTÓRIO (Simulado/Default se não existir) ---
    // Nota: Se o arquivo não existir, ele vai cair no default ou erro, 
    // mas para o teste vamos assumir que o usuário vai criar ou usar o default.
    // Para garantir que funcione, vamos criar um arquivo temporário para o Cliente B
    
    const fs = await import('fs/promises');
    const path = await import('path');
    
    const mockClientB = {
        ...configA,
        id: clientB,
        business: {
            name: "Consultório Dra. Ana",
            type: "Dentista",
            category: "Saúde",
            phone: "11999992222",
            address: "Rua da Saúde, 500"
        },
        ai: {
            name: "AnaBot",
            personality: "carinhosa e atenciosa",
            greeting: "Olá! Sou a assistente da Dra. Ana. Como posso cuidar do seu sorriso hoje?"
        },
        services: [
            { id: "limpeza", name: "Limpeza", price: 200, duration: 60, category: "Geral" }
        ]
    };

    await fs.writeFile(
        path.join(process.cwd(), "src", "config", "clients", `${clientB}.json`),
        JSON.stringify(mockClientB, null, 2)
    );

    console.log(`\n🦷 CARREGANDO CLIENTE B: ${clientB}`);
    await builder.loadClient(clientB);
    const configB = builder.getConfig();

    console.log(`   • Nome: ${configB.business.name}`);
    console.log(`   • Personalidade: ${configB.ai.personality}`);
    console.log(`   • Saudação: "${configB.ai.greeting}"`);

    const promptB = builder.buildAgentPrompt();
    console.log(`   • Trecho do Prompt: "${promptB.split('\n').find(l => l.includes('Você é'))}"`);

    console.log("\n✨ CONCLUSÃO:");
    console.log("O sistema usou a MESMA classe (PromptBuilder) e o MESMO código.");
    console.log("Mas gerou instruções COMPLETAMENTE DIFERENTES para a IA baseadas no JSON do cliente.");
    console.log("Isso garante que cada bot tenha sua própria 'alma' e regras de negócio.");

    // Limpeza
    await fs.unlink(path.join(process.cwd(), "src", "config", "clients", `${clientB}.json`));
}

demonstrateMultiTenancy();
