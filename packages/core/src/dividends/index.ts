/**
 * Temettü listesi — backend `/api/dividends/bist` (plan özelliği `dividend_list`).
 *
 * Her hisse için son 5 yılın temettüleri (tutar, ödeme öncesi fiyat, verim) ve son 3 yılın FAVÖK ile net
 * dönem kârı. Yılın verimi, o yıldaki temettü verimlerinin ortalamasıdır. Hücre rengi yıllık değişimin
 * yönünü gösterir; öneri değildir.
 */
import type { ISODate } from '../types';
import { formatCompact } from '../format';

/** source: yahoo | kap (yalnızca KAP'ta bulundu) | yahoo+kap (ikisinde de var) */
export interface DividendPayment { date: ISODate; amount: number; price: number | null; yield: number | null; source: string }
/** kap: none = KAP'ta genel kurul kâr payı dağıtılmamasına karar verdi; absent = KAP'ta kâr payı bildirimi yok; null = ödeme var / KAP kontrol edilmedi */
export interface DividendYear { year: number; payments: DividendPayment[]; yield: number | null; total: number; kap: 'none' | 'absent' | null }
/** usd: dönem sonu (yıl / çeyrek sonu) kuruyla ABD doları karşılığı; prev: önceki dönem */
export interface FinMetric {
  value: number; usd: number | null; prev: number | null; prevUsd: number | null;
  changeNominal: number | null; changeUsd: number | null;
}
export interface FinCell {
  year: number; ebitda: FinMetric | null; netIncome: FinMetric | null;
  toneNominal: number | null; toneUsd: number | null;
}
export type QMetric = FinMetric;
export interface QuarterCell {
  q: 1 | 2 | 3 | 4; reported: boolean; revenue: QMetric | null; ebitda: QMetric | null; netIncome: QMetric | null;
  toneNominal: number | null; toneUsd: number | null;
}
export interface YtdCell { revenue: QMetric | null; ebitda: QMetric | null; netIncome: QMetric | null; toneNominal: number | null; toneUsd: number | null }
/** Bu yılın çeyrekleri ve açıklanan çeyreklerin toplamının geçen yılın aynı dönemiyle karşılaştırması */
export interface QuarterlyBlock { year: number; reported: number[]; quarters: QuarterCell[]; ytd: YtdCell }

export interface DividendRow {
  symbol: string; name: string | null; price: number | null; priceDay: ISODate | null;
  currency: string; years: DividendYear[]; paidYears: number; lastPaidYear: number | null; kapChecked: boolean;
  /** haftalık kapanış [tarih, fiyat] (son 5 yıl, bölünmeye göre düzeltilmiş) */
  prices: [ISODate, number][];
  avgYield: number; avgPaidYield: number | null; lastYield: number | null;
  financials: FinCell[]; ebitdaNote: string | null; quarterly: QuarterlyBlock;
}
export interface DividendList {
  asOf: ISODate; years: number[]; source: string; disclaimer: string; rows: DividendRow[];
}

const metric = (m: any): FinMetric | null => m ? {
  value: m.value, usd: m.usd ?? null, prev: m.prev ?? null, prevUsd: m.prev_usd ?? null,
  changeNominal: m.change_nominal ?? null, changeUsd: m.change_usd ?? null,
} : null;
const qm = metric;

export function parseDividendList(raw: Record<string, any>): DividendList {
  return {
    asOf: raw.as_of, years: raw.years, source: raw.source, disclaimer: raw.disclaimer ?? '',
    rows: (raw.rows ?? []).map((r: any): DividendRow => ({
      symbol: r.symbol, name: r.name ?? null, price: r.price ?? null, priceDay: r.price_day ?? null,
      currency: r.currency, paidYears: r.paid_years, kapChecked: !!r.kap_checked, prices: r.prices ?? [], lastPaidYear: r.last_paid_year ?? null, avgYield: r.avg_yield, avgPaidYield: r.avg_paid_yield ?? null,
      lastYield: r.last_yield ?? null, ebitdaNote: r.ebitda_note ?? null,
      years: r.years.map((y: any): DividendYear => ({
        year: y.year, yield: y.yield ?? null, total: y.total, kap: y.kap ?? null,
        payments: y.payments.map((p: any): DividendPayment => ({ date: p.date, amount: p.amount, price: p.price ?? null, yield: p.yield ?? null, source: p.source ?? 'yahoo' })),
      })),
      quarterly: {
        year: r.quarterly.year, reported: r.quarterly.reported,
        quarters: r.quarterly.quarters.map((c: any): QuarterCell => ({
          q: c.q, reported: c.reported, revenue: qm(c.revenue), ebitda: qm(c.ebitda), netIncome: qm(c.net_income),
          toneNominal: c.tone_nominal ?? null, toneUsd: c.tone_usd ?? null,
        })),
        ytd: { revenue: qm(r.quarterly.ytd.revenue), ebitda: qm(r.quarterly.ytd.ebitda), netIncome: qm(r.quarterly.ytd.net_income),
          toneNominal: r.quarterly.ytd.tone_nominal ?? null, toneUsd: r.quarterly.ytd.tone_usd ?? null },
      },
      financials: r.financials.map((c: any): FinCell => ({
        year: c.year, ebitda: metric(c.ebitda), netIncome: metric(c.net_income),
        toneNominal: c.tone_nominal ?? null, toneUsd: c.tone_usd ?? null,
      })),
    })),
  };
}

export type TrendBasis = 'usd' | 'nominal';
export const qTone = (c: { toneNominal: number | null; toneUsd: number | null }, basis: TrendBasis): number | null =>
  (basis === 'usd' ? c.toneUsd : c.toneNominal);
export const metricChange = (m: FinMetric | null, basis: TrendBasis): number | null => (m ? (basis === 'usd' ? m.changeUsd : m.changeNominal) : null);
export const qChange = (m: QMetric | null, basis: TrendBasis): number | null => (m ? (basis === 'usd' ? m.changeUsd : m.changeNominal) : null);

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
/** ABD doları karşılığı: 403261234 -> "$403,26 Mn" */
export function compactUsd(value: number): string {
  return `${value < 0 ? '-' : ''}$${formatCompact(Math.abs(value))}`;
}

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
