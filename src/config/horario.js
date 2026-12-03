/**
 * Horário de funcionamento com EXCEÇÕES por dia (ex.: seg a sex 9h-19h, sábado 9h-14h).
 * schedule = { days: [1..6], hours: { start, end }, byDay?: { "6": { start, end } } }
 */

const toMin = (t) => {
    const [h, m] = String(t || "").split(":").map(Number);
    return h * 60 + (m || 0);
};

/** Horário de um dia da semana (0 = domingo); sem exceção, vale o horário geral */
export function horasDoDia(schedule, dia) {
    return schedule?.byDay?.[dia] || schedule?.byDay?.[String(dia)] || schedule?.hours;
}

/** Horário de uma data "AAAA-MM-DD" (data inválida = horário geral) */
export function horasDaData(schedule, data) {
    const dia = new Date(`${data}T12:00:00`).getDay();
    return Number.isNaN(dia) ? schedule?.hours : horasDoDia(schedule, dia);
}

/** Do mais cedo que abre ao mais tarde que fecha na semana (para conferir respostas sem saber o dia) */
export function limitesDaSemana(schedule) {
    const todos = [schedule?.hours, ...Object.values(schedule?.byDay || {})].filter((h) => h?.start && h?.end);
    if (!todos.length) return null;
    return {
        start: todos.reduce((a, h) => (toMin(h.start) < toMin(a) ? h.start : a), todos[0].start),
        end: todos.reduce((a, h) => (toMin(h.end) > toMin(a) ? h.end : a), todos[0].end),
    };
}
