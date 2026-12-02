// Silencia os logs do sistema durante os testes (o executor do Node no
// Windows se perde com muito texto/emoji no stdout). Para depurar: BOTAI_TEST_LOGS=1
process.env.WHATSAPP_MOCK = "true";
process.env.SEMANTIC_SEARCH = "off"; // testes não dependem do LM Studio
if (!process.env.BOTAI_TEST_LOGS) {
    for (const k of ["log", "info", "warn", "error"]) console[k] = () => {};
}
