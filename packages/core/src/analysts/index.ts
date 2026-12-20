/**
 * Analist görüşleri — lisanslı kaynaktan içe aktarılan, üçüncü taraf analistlerin özeti
 * (backend `/api/securities/{sembol}/analysts`, plan özelliği `analyst_consensus`).
 *
 * Hayvar'ın görüşü değildir: her metin kaynağı, tarihi ve analist sayısını taşır. Fark
 * olgusal yazılır ("medyan beklenti son fiyatın %3,3 altında"); "potansiyel" denmez.
 * Metinler `checkCopy(t, { allow: ANALYST_SECTION_ALLOWED })` denetiminden geçer (test).
 */
import type { Currency } from '../types';
import { formatPercent, formatTRDate, formatTRNumber } from '../format';

export interface AnalystConsensus {
  symbol: string;
  name?: string | null;
  source: string;
  asOf: string;
  analysts: number;
  ratings: { buy: number; hold: number; sell: number };
  shares: { buy: number | null; hold: number | null; sell: number | null };
  target: {
    low: number | null; median: number | null; high: number | null; count: number | null;
    currency: Currency | string; horizonMonths: number;
    vsPrice: { low: number | null; median: number | null; high: number | null } | null;
  } | null;
  price: number | null;
  priceCurrency: Currency | string;
  priceDay: string | null;
  notes: string[];
  disclaimer: string;
}

export function parseAnalysts(raw: Record<string, any>): AnalystConsensus {
  const t = raw.target;
  return {
    symbol: raw.symbol, name: raw.name ?? null, source: raw.source, asOf: raw.as_of, analysts: raw.analysts ?? 0,
    ratings: raw.ratings, shares: raw.shares,
    target: t ? {
      low: t.low ?? null, median: t.median ?? null, high: t.high ?? null, count: t.count ?? null,
      currency: t.currency, horizonMonths: t.horizon_months ?? 12, vsPrice: t.vs_price ?? null,
    } : null,
    price: raw.price ?? null, priceCurrency: raw.price_currency, priceDay: raw.price_day ?? null,
    notes: raw.notes ?? [], disclaimer: raw.disclaimer ?? '',
  };
}

/** "50 analist · Kaynak X · 18 Aralık 2026" */
export function analystSourceLine(a: AnalystConsensus): string {
  return `${a.analysts} analist · Kaynak: ${a.source} · ${formatTRDate(a.asOf)}`;
}

export function ratingRows(a: AnalystConsensus): { key: 'buy' | 'hold' | 'sell'; label: string; count: number; share: string }[] {
  return ([['buy', 'Al'], ['hold', 'Tut'], ['sell', 'Sat']] as const).map(([key, label]) => ({
    key, label, count: a.ratings[key], share: formatPercent(a.shares[key], { decimals: 0 }),
  }));
}

function diff(v: number | null | undefined): string {
  if (v == null) return '';
  if (Math.abs(v) < 0.0005) return 'son fiyata eşit';
  return `son fiyatın ${formatPercent(Math.abs(v))} ${v > 0 ? 'üzerinde' : 'altında'}`;
}

/** Fiyat beklentisi satırları: "Medyan · 150,00 USD · son fiyatın %3,3 altında" */
export function targetRows(a: AnalystConsensus): { label: string; value: string; diff: string }[] {
  const t = a.target;
  if (!t) return [];
  return ([['high', 'En yüksek'], ['median', 'Medyan'], ['low', 'En düşük']] as const)
    .filter(([k]) => t[k] != null)
    .map(([k, label]) => ({
      label,
      value: `${formatTRNumber(t[k]!, { decimals: 2, minDecimals: 2 })} ${t.currency}`,
      diff: diff(t.vsPrice?.[k]),
    }));
}

export function analystTexts(a: AnalystConsensus): string[] {
  return [analystSourceLine(a), a.disclaimer, ...a.notes,
    ...ratingRows(a).map((r) => `${r.label} ${r.share}`),
    ...targetRows(a).map((r) => `${r.label} ${r.value} ${r.diff}`)].filter(Boolean);
}
