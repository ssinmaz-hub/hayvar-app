/**
 * Temettü listesi — backend `/api/dividends/bist` (plan özelliği `dividend_list`).
 *
 * Her hisse için son 5 yılın temettüleri (tutar, ödeme öncesi fiyat, verim) ve son 3 yılın FAVÖK ile net
 * dönem kârı. Yılın verimi, o yıldaki temettü verimlerinin ortalamasıdır. Hücre rengi yıllık değişimin
 * yönünü gösterir; öneri değildir.
 */
import type { ISODate } from '../types';
import { formatCompact } from '../format';

export interface DividendPayment { date: ISODate; amount: number; price: number | null; yield: number | null }
export interface DividendYear { year: number; payments: DividendPayment[]; yield: number | null; total: number }
export interface FinMetric {
  value: number; usd: number | null;
  changeNominal: number | null; changeUsd: number | null;
}
export interface FinCell {
  year: number; ebitda: FinMetric | null; netIncome: FinMetric | null;
  toneNominal: number | null; toneUsd: number | null;
}
export interface DividendRow {
  symbol: string; name: string | null; price: number | null; priceDay: ISODate | null;
  currency: string; years: DividendYear[]; paidYears: number;
  avgYield: number; avgPaidYield: number | null; lastYield: number | null;
  financials: FinCell[]; ebitdaNote: string | null;
}
export interface DividendList {
  asOf: ISODate; years: number[]; source: string; disclaimer: string; rows: DividendRow[];
}

const metric = (m: any): FinMetric | null => m ? {
  value: m.value, usd: m.usd ?? null, changeNominal: m.change_nominal ?? null, changeUsd: m.change_usd ?? null,
} : null;

export function parseDividendList(raw: Record<string, any>): DividendList {
  return {
    asOf: raw.as_of, years: raw.years, source: raw.source, disclaimer: raw.disclaimer ?? '',
    rows: (raw.rows ?? []).map((r: any): DividendRow => ({
      symbol: r.symbol, name: r.name ?? null, price: r.price ?? null, priceDay: r.price_day ?? null,
      currency: r.currency, paidYears: r.paid_years, avgYield: r.avg_yield, avgPaidYield: r.avg_paid_yield ?? null,
      lastYield: r.last_yield ?? null, ebitdaNote: r.ebitda_note ?? null,
      years: r.years.map((y: any): DividendYear => ({
        year: y.year, yield: y.yield ?? null, total: y.total,
        payments: y.payments.map((p: any): DividendPayment => ({ date: p.date, amount: p.amount, price: p.price ?? null, yield: p.yield ?? null })),
      })),
      financials: r.financials.map((c: any): FinCell => ({
        year: c.year, ebitda: metric(c.ebitda), netIncome: metric(c.net_income),
        toneNominal: c.tone_nominal ?? null, toneUsd: c.tone_usd ?? null,
      })),
    })),
  };
}

export type TrendBasis = 'usd' | 'nominal';
export const cellTone = (c: FinCell, basis: TrendBasis): number | null => (basis === 'usd' ? c.toneUsd : c.toneNominal);

/**
 * Ton (-1…+1) → hücre rengi. Yeşil artış, kırmızı düşüş; yoğunluk değişimin büyüklüğüdür.
 * Ton 0 (çelişen işaretler / değişim yok) nötr sarımsı gri, null (veri yok) renksiz.
 */
export function trendTint(tone: number | null): { bg: string; fg: string; label: string } {
  if (tone === null) return { bg: 'transparent', fg: '#5B6B7C', label: 'karşılaştırma yok' };
  if (Math.abs(tone) < 0.05) return { bg: '#F1EFE7', fg: '#5B4A12', label: 'karışık / yatay' };
  const a = (0.12 + 0.38 * Math.min(1, Math.abs(tone))).toFixed(2);
  return tone > 0
    ? { bg: `rgba(18,122,75,${a})`, fg: '#0B4A2C', label: 'yükseliş' }
    : { bg: `rgba(180,35,24,${a})`, fg: '#7A1710', label: 'düşüş' };
}

const SYMBOL: Record<string, string> = { TRY: '₺', USD: '$', EUR: '€' };
/** 627466895000 TRY -> "627,47 Mr ₺"; zarar "-1,2 Mr ₺" */
export function compactMoney(value: number, currency: string): string {
  return `${formatCompact(value)} ${SYMBOL[currency] ?? currency}`;
}

/** Sıralama anahtarları */
export type DividendSort = 'avg' | 'last' | 'years' | 'name';
export function sortDividendRows(rows: DividendRow[], by: DividendSort): DividendRow[] {
  const key = (r: DividendRow): number | string => by === 'avg' ? -r.avgYield : by === 'last' ? -(r.lastYield ?? -1)
    : by === 'years' ? -r.paidYears * 10 - r.avgYield : r.symbol;
  return [...rows].sort((a, b) => { const x = key(a), y = key(b); return x < y ? -1 : x > y ? 1 : 0; });
}
