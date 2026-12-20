/**
 * Türkçe sayı biçimi: binlik ayırıcı ".", ondalık ayırıcı ",".  1234567,891 -> "1.234.567,89"
 * Intl'e bağlı değildir: React Native/Hermes'te ve sunucuda aynı sonucu verir.
 */
import type { Currency, ISODate, ISODateTime } from '../types';

export const CURRENCY_SYMBOL: Record<Currency, string> = { TRY: '₺', USD: '$', EUR: '€' };

export interface NumberFormatOptions {
  decimals?: number;          // sabit ondalık (varsayılan 2)
  minDecimals?: number;       // ondalıkları kırp ama en az bu kadar bırak
  sign?: boolean;             // pozitiflerde "+" göster
}

export function formatTRNumber(value: number, opts: NumberFormatOptions = {}): string {
  if (!Number.isFinite(value)) return '–';
  const decimals = opts.decimals ?? 2;
  const negative = value < 0;
  // Yuvarlama: kayan nokta hatalarını (1,005 -> 1,00) önlemek için üstel gösterimle
  const rounded = Number(`${Math.round(Number(`${Math.abs(value)}e${decimals}`))}e-${decimals}`);
  let [intPart, fracPart = ''] = rounded.toFixed(decimals).split('.');
  intPart = (intPart ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (opts.minDecimals !== undefined) {
    fracPart = fracPart.replace(/0+$/, '');
    while (fracPart.length < opts.minDecimals) fracPart += '0';
  }
  const body = fracPart ? `${intPart},${fracPart}` : intPart;
  const isZero = rounded === 0;
  if (negative && !isZero) return `-${body}`;
  return opts.sign && !isZero ? `+${body}` : body;
}

/** "₺1.234,56" / "$1.234,56" — Türkçede sembol başta kullanımı uygulamada standart kabul edildi. */
export function formatMoney(value: number, currency: Currency, opts: NumberFormatOptions = {}): string {
  const s = formatTRNumber(value, opts);
  if (s === '–') return s;
  const sym = CURRENCY_SYMBOL[currency];
  if (s.startsWith('-')) return `-${sym}${s.slice(1)}`;
  if (s.startsWith('+')) return `+${sym}${s.slice(1)}`;
  return `${sym}${s}`;
}

/** Türkçede yüzde işareti sayıdan önce gelir: 0,125 -> "%12,5" */
export function formatPercent(ratio: number | null | undefined, opts: NumberFormatOptions = {}): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '–';
  const s = formatTRNumber(ratio * 100, { decimals: opts.decimals ?? 1, sign: opts.sign, minDecimals: opts.minDecimals });
  if (s.startsWith('-')) return `-%${s.slice(1)}`;
  if (s.startsWith('+')) return `+%${s.slice(1)}`;
  return `%${s}`;
}

/** Çarpan: 12,3x */
export function formatMultiple(value: number | null | undefined, decimals = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '–';
  return `${formatTRNumber(value, { decimals })}x`;
}

/** Kısa büyüklük: 1.250.000 -> "1,25 Mn", 3.400.000.000 -> "3,4 Mr" */
export function formatCompact(value: number): string {
  const abs = Math.abs(value);
  const units: [number, string][] = [[1e12, 'Tn'], [1e9, 'Mr'], [1e6, 'Mn'], [1e3, 'B']];
  for (const [n, u] of units) {
    if (abs >= n) return `${formatTRNumber(value / n, { decimals: 2, minDecimals: 0 })} ${u}`;
  }
  return formatTRNumber(value, { decimals: 0 });
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

/** "2026-12-20" -> "20 Aralık 2026" */
export function formatTRDate(d: ISODate | ISODateTime): string {
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return `${day} ${MONTHS[(m ?? 1) - 1]} ${y}`;
}

/** Zaman damgası, İstanbul saatiyle: "20 Aralık 2026 09:30" (UTC+3, yaz saati yok) */
export function formatTRDateTime(iso: ISODateTime): string {
  const t = new Date(iso);
  const ist = new Date(t.getTime() + 3 * 3600_000);
  const date = ist.toISOString().slice(0, 10);
  const hm = ist.toISOString().slice(11, 16);
  return `${formatTRDate(date)} ${hm}`;
}

/** Türkçe sayı metnini çözümler: "1.234,56" -> 1234.56 (kullanıcı girişi için) */
export function parseTRNumber(text: string): number | null {
  const cleaned = text.trim().replace(/[₺$€%\s]/g, '');
  if (!/^[-+]?\d{1,3}(\.\d{3})*(,\d+)?$|^[-+]?\d+(,\d+)?$/.test(cleaned)) return null;
  return Number(cleaned.replace(/\./g, '').replace(',', '.'));
}
