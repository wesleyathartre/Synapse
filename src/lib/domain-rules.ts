/**
 * Regras únicas de domínio para datas, vencimentos e status vigentes.
 * Fonte única da verdade usada em Dashboard, Apólices, Boletos, Financeiro e Assistente.
 */

export const ACTIVE_POLICY_STATUSES = ['ATIVA', 'A_VENCER', 'RENOVADA'] as const;

/**
 * Converte input de data (ex.: "2026-12-20", "20/12/2026" ou ISO à meia-noite UTC)
 * para meio-dia UTC (12:00:00Z), evitando deslocamento de -1 dia por fuso (UTC-3).
 */
export function parseDueDate(value: string | Date): Date {
  if (value instanceof Date) return new Date(value);
  const str = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return new Date(`${str}T12:00:00.000Z`);
  }
  const isoMidnight = str.match(/^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.\d+)?Z?$/);
  if (isoMidnight?.[1]) {
    return new Date(`${isoMidnight[1]}T12:00:00.000Z`);
  }
  const br = str.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) {
    return new Date(`${br[3]}-${br[2]}-${br[1]}T12:00:00.000Z`);
  }
  return new Date(str);
}

/** Retorna a data civil corrente no fuso de Brasília (YYYY-MM-DD). */
export function todayBrazilYMD(ref = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(ref);
}

/** Soma meses em UTC mantendo 12:00Z e evitando overflow de fim de mês (ex.: 31/01 -> 28/02). */
export function addMonthsSafeUTC(base: Date, monthsToAdd: number): Date {
  const year = base.getUTCFullYear();
  const month = base.getUTCMonth() + monthsToAdd;
  const day = base.getUTCDate();
  const targetFirst = new Date(Date.UTC(year, month, 1, 12, 0, 0, 0));
  const lastDay = new Date(Date.UTC(targetFirst.getUTCFullYear(), targetFirst.getUTCMonth() + 1, 0)).getUTCDate();
  targetFirst.setUTCDate(Math.min(day, lastDay));
  return targetFirst;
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
