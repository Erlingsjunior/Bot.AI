export class ResponseValidator {
    constructor(config) {
        this.config = config;
    }

    /**
     * Valida resposta antes de enviar ao usuário
     * Remove menções a serviços que não existem na config
     */
    validate(response) {
        let cleaned = response;
        const issues = [];

        // 1. LISTA DE SERVIÇOS VÁLIDOS (deste cliente)
        const validServices = this.config.services.map((s) =>
            s.name.toLowerCase()
        );

        // 2. LISTA DE SERVIÇOS COMUNS QUE NÃO DEVEM APARECER
        const commonServices = [
            "barba",
            "corte",
            "sobrancelha",
            "manicure",
            "pedicure",
            "pizza",
            "hamburguer",
            "açaí",
            "massagem",
            "depilação",
        ];

        // 3. VERIFICAR SE MENCIONOU SERVIÇOS INVÁLIDOS
        commonServices.forEach((service) => {
            // Se mencionou o serviço MAS ele não está na lista válida
            const regex = new RegExp(`\\b${service}\\b`, "gi");
            if (regex.test(cleaned) && !validServices.includes(service)) {
                issues.push(
                    `Mencionou "${service}" que não existe neste negócio`
                );

                // REMOVER a menção
                cleaned = cleaned.replace(
                    new RegExp(`(ou |, )?${service}\\??`, "gi"),
                    ""
                );
                cleaned = cleaned.replace(/\s+/g, " ").trim();

                // Limpar resquícios
                cleaned = cleaned.replace(/,\s*\)/, ")");
                cleaned = cleaned.replace(/\(\s*\)/, "");
                cleaned = cleaned.replace(/\s{2,}/g, " ");
            }
        });

        // 4. LOG DE CORREÇÕES
        if (issues.length > 0) {
            console.log("⚠️  CONTAMINAÇÃO DETECTADA E CORRIGIDA:");
            issues.forEach((issue) => console.log(`   ❌ ${issue}`));
            console.log(`   ✅ Resposta limpa enviada ao usuário\n`);
        }

        return cleaned.trim();
    }

    /**
     * Verifica se resposta está válida para este tipo de negócio
     */
    isValid(response) {
        const businessType = this.config.business.type.toLowerCase();

        // Palavras que NÃO devem aparecer em cada tipo
        const forbidden = {
            psicólogo: ["barba", "corte", "cabelo", "pizza", "hamburguer"],
            barbearia: ["terapia", "sessão", "consulta", "pizza"],
            restaurante: ["barba", "corte", "terapia", "consulta"],
            "clínico geral": ["barba", "corte", "pizza", "hamburguer"],
        };

        const forbiddenWords = forbidden[businessType] || [];

        for (const word of forbiddenWords) {
            if (new RegExp(`\\b${word}\\b`, "i").test(response)) {
                return false;
            }
        }

        return true;
    }
}
