/**
 * Regras únicas de domínio para datas, vencimentos e status vigentes.
 * Fonte única da verdade usada em Dashboard, Apólices, Boletos, Financeiro e Assistente.
 */

export const ACTIVE_POLICY_STATUSES = ['ATIVA', 'A_VENCER', 'RENOVADA'] as const;

/**
 * Converte input de data (ex.: "2026-12-20") para meio-dia UTC (12:00:00Z),
 * evitando deslocamento de dia por fuso horário (UTC-3).
 */
export function parseDueDate(value: string | Date): Date {
  if (value instanceof Date) return new Date(value);
  const str = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return new Date(`${str}T12:00:00.000Z`);
  }
  return new Date(str);
}

/** Início e fim do dia corrente em UTC (alinhado ao armazenamento em 12:00Z). */
export function todayBounds(ref = new Date()) {
  const y = ref.getUTCFullYear();
  const m = ref.getUTCMonth();
  const d = ref.getUTCDate();
  const startOfToday = new Date(Date.UTC(y, m, d, 0, 0, 0, 0));
  const endOfToday = new Date(Date.UTC(y, m, d, 23, 59, 59, 999));
  const endIn3Days = new Date(Date.UTC(y, m, d + 3, 23, 59, 59, 999));
  const endIn7Days = new Date(Date.UTC(y, m, d + 7, 23, 59, 59, 999));
  return { startOfToday, endOfToday, endIn3Days, endIn7Days };
}

/** Critério único de boleto vencido: status VENCIDO ou PENDENTE com vencimento anterior a hoje. */
export function isBoletoOverdue(boleto: { status: string; dueDate: Date | string }, startOfToday: Date): boolean {
  if (boleto.status === 'PAGO' || boleto.status === 'CANCELADO') return false;
  if (boleto.status === 'VENCIDO') return true;
  if (boleto.status === 'PENDENTE') {
    return new Date(boleto.dueDate) < startOfToday;
  }
  return false;
}
