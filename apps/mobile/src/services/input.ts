/** Kullanıcı girişlerini çözümleme (form alanları). */
import { formatTRNumber, parseDate, parseTRNumber } from '@hayvar/core';

/** "1.234,56", "12,5", "1234.5" (nokta ondalık) kabul edilir. Boş -> undefined, geçersiz -> null */
export function parseInputNumber(text: string): number | undefined | null {
  const t = text.trim();
  if (!t) return undefined;
  const tr = parseTRNumber(t);
  if (tr !== null) return tr;
  if (/^\d+\.\d+$/.test(t) && !/^\d{1,3}\.\d{3}$/.test(t)) return Number(t);
  return null;
}

/** "05.07.2025" veya "5/7/2025" (gün önce) -> ISO */
export const parseInputDate = (text: string) => parseDate(text, 'dmy');

export function isoToInput(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

export const numToInput = (n?: number, decimals = 6) =>
  n === undefined ? '' : formatTRNumber(n, { decimals, minDecimals: 0 });

export const todayISO = () => {
  // İstanbul saatine göre bugün (UTC+3)
  return new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
};
