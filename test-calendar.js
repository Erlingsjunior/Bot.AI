import { Database } from "./src/services/database.js";

async function test() {
    console.log("🧪 Iniciando teste do Google Calendar Integration...");

    const db = new Database();
    await db.init();

    console.log("\n--- Teste de Disponibilidade (Mock) ---");
    // Testar checkAvailability (vai falhar no calendar se não tiver credenciais, mas deve funcionar no DB local)
    const isFree = await db.checkAvailability("2023-12-25", "10:00", "default");
    console.log(`Horário 25/12 10:00 livre? ${isFree}`);

    console.log("\n--- Teste de Agendamento (Mock) ---");
    const appointment = {
        clientId: "default",
        telefone: "5511999999999",
        nome: "Teste Calendar",
        servicos: ["Corte"],
        data: "2023-12-25",
        hora: "10:00",
        profissional: "Barbeiro Teste"
    };

    const id = await db.saveAppointment(appointment);
    console.log(`Agendamento criado com ID: ${id}`);

    console.log("\n--- Verificando se salvou no DB ---");
    const saved = db.getAppointments({ phone: "5511999999999" });
    console.log(`Encontrados: ${saved.length}`);
    console.log(saved[0]);

    console.log("\n✅ Teste concluído!");
}

test().catch(console.error);
