/**
 * Adil değer (model değeri) ve finansal sağlık skoru — backend `app/analysis.py` sonucu.
 *
 * Burada yalnızca API yanıtını uygulama tipine çevirme ve metinleştirme yapılır.
 * Dil kuralı: model değeri "ucuz/pahalı", "hedef fiyat" veya "potansiyel" olarak sunulmaz;
 * fiyatla farkı olgusal biçimde yazılır ("model değeri fiyatın %12 üzerinde"). Bu modülün
 * ürettiği tüm metinler `checkCopy` denetiminden geçer (test).
 */
import type { Currency } from '../types';
import { formatPercent, formatTRNumber } from '../format';
import type { ValuationInputItem } from '../valuation';

export type FairValueModelKey = 'dcf' | 'pe_history' | 'pb_history' | 'ddm';
export type FairValueStatus = 'ok' | 'negative' | 'not_meaningful' | 'unavailable' | 'outlier';

export interface FairValueModel {
  key: FairValueModelKey;
  label: string;
  value: number | null;
  status: FairValueStatus;
  formula: string;
  inputs: ValuationInputItem[];
  assumptions: string[];
  note?: string | null;
  /** DCF: iskonto oranı ±1 puan */
  sensitivity?: { rMinus1: number; rPlus1: number } | null;
}

export interface FairValue {
  symbol: string;
  price: number;
  priceDay: string;
  priceCurrency: Currency;
  fiscalYear: number | null;
  value: number | null;
  low: number | null;
  high: number | null;
  /** model değeri / fiyat − 1 */
  difference: number | null;
  modelsUsed: number;
  models: FairValueModel[];
  assumptions: string[];
  notes: string[];
  source: string;
}

export interface HealthCheck {
  key: string;
  label: string;
  category: string;
  unit: '%' | 'x' | 'n';
  value: number | null;
  score: number | null;
  rule: string;
  text: string;
  note?: string | null;
}

export interface HealthCategory {
  key: 'profitability' | 'growth' | 'balance' | 'cash';
  label: string;
  weight: number;
  score: number | null;
  checks: HealthCheck[];
}

export interface Health {
  symbol: string;
  status: 'ok' | 'insufficient';
  fiscalYear: number | null;
  score: number | null;
  /** 1–5 */
  rating: number | null;
  label: string | null;
  checksUsed: number;
  categories: HealthCategory[];
  previous: { fiscalYear: number; rating: number; change: number } | null;
  highlights: { kind: 'strength' | 'weakness'; text: string }[];
  notes: string[];
  locked: string[];
  source: string;
}

export function parseFairValue(raw: Record<string, any>, source = 'Hayvar API'): FairValue {
  return {
    symbol: raw.symbol,
    price: raw.price,
    priceDay: raw.price_day,
    priceCurrency: raw.price_currency,
    fiscalYear: raw.fiscal_year ?? null,
    value: raw.fair_value ?? null,
    low: raw.low ?? null,
    high: raw.high ?? null,
    difference: raw.difference ?? null,
    modelsUsed: raw.models_used ?? 0,
    models: (raw.models ?? []).map((m: Record<string, any>): FairValueModel => ({
      key: m.key, label: m.label, value: m.value ?? null, status: m.status, formula: m.formula,
      inputs: m.inputs ?? [], assumptions: m.assumptions ?? [], note: m.note ?? null,
      sensitivity: m.sensitivity ? { rMinus1: m.sensitivity.r_minus_1, rPlus1: m.sensitivity.r_plus_1 } : null,
    })),
    assumptions: raw.assumptions ?? [],
    notes: raw.notes ?? [],
    source,
  };
}

export function parseHealth(raw: Record<string, any>, source = 'Hayvar API'): Health {
  return {
    symbol: raw.symbol,
    status: raw.status === 'ok' ? 'ok' : 'insufficient',
    fiscalYear: raw.fiscal_year ?? null,
    score: raw.score ?? null,
    rating: raw.rating ?? null,
    label: raw.label ?? null,
    checksUsed: raw.checks_used ?? 0,
    categories: (raw.categories ?? []).map((c: Record<string, any>): HealthCategory => ({
      key: c.key, label: c.label, weight: c.weight, score: c.score ?? null,
      checks: (c.checks ?? []).map((x: Record<string, any>): HealthCheck => ({
        key: x.key, label: x.label, category: x.category, unit: x.unit, value: x.value ?? null,
        score: x.score ?? null, rule: x.rule, text: x.text, note: x.note ?? null,
      })),
    })),
    previous: raw.previous
      ? { fiscalYear: raw.previous.fiscal_year, rating: raw.previous.rating, change: raw.previous.change }
      : null,
    highlights: raw.highlights ?? [],
    notes: raw.notes ?? [],
    locked: raw.locked ?? [],
    source,
  };
}

const MODEL_STATUS: Record<Exclude<FairValueStatus, 'ok'>, string> = {
  negative: 'Uygulanamadı (negatif)',
  not_meaningful: 'Uygun değil',
  unavailable: 'Hesaplanamadı',
  outlier: 'Uç değer, dışlandı',
};

export function formatPrice(v: number | null | undefined, ccy: Currency | string): string {
  if (v == null) return '–';
  return `${formatTRNumber(v, { decimals: 2, minDecimals: 2 })} ${ccy}`;
}

export function modelValueText(m: FairValueModel, ccy: Currency | string): string {
  if (m.status === 'ok' && m.value != null) return formatPrice(m.value, ccy);
  return MODEL_STATUS[m.status === 'ok' ? 'unavailable' : m.status];
}

/** Olgusal fark cümlesi: "Model değeri fiyatın %12,3 üzerinde" — ucuz/pahalı denmez. */
export function differenceText(fv: FairValue): string | null {
  const d = fv.difference;
  if (d == null) return null;
  if (Math.abs(d) < 0.005) return 'Model değeri fiyata yakın';
  return `Model değeri fiyatın ${formatPercent(Math.abs(d))} ${d > 0 ? 'üzerinde' : 'altında'}`;
}

export function rangeText(fv: FairValue): string | null {
  if (fv.low == null || fv.high == null) return null;
  if (fv.modelsUsed < 2) return `${fv.modelsUsed} model`;
  return `Model aralığı ${formatPrice(fv.low, fv.priceCurrency)} – ${formatPrice(fv.high, fv.priceCurrency)} · ${fv.modelsUsed} model`;
}

/** "3,7 / 5" */
export function ratingText(h: Health): string {
  return h.rating == null ? '–' : `${formatTRNumber(h.rating, { decimals: 1, minDecimals: 1 })} / 5`;
}

export function scoreText(v: number | null | undefined): string {
  return v == null ? '–' : formatTRNumber(Math.round(v), { decimals: 0 });
}

export function previousText(h: Health): string | null {
  if (!h.previous) return null;
  const c = h.previous.change;
  const dir = Math.abs(c) < 0.05 ? 'değişmedi' : c > 0 ? `${formatTRNumber(c, { decimals: 1, minDecimals: 1 })} puan arttı` :
    `${formatTRNumber(-c, { decimals: 1, minDecimals: 1 })} puan azaldı`;
  return `FY${h.previous.fiscalYear}'e göre ${dir}`;
}

/** Bu modülün kullanıcıya gösterebileceği tüm metinler (uyum testi için). */
export function analysisTexts(fv: FairValue | null, h: Health | null): string[] {
  const out: string[] = [];
  if (fv) {
    out.push(...fv.assumptions, ...fv.notes, differenceText(fv) ?? '', rangeText(fv) ?? '');
    for (const m of fv.models) out.push(m.label, m.formula, m.note ?? '', ...m.assumptions, modelValueText(m, fv.priceCurrency));
  }
  if (h) {
    out.push(h.label ?? '', ...h.notes, ...h.highlights.map((x) => x.text), previousText(h) ?? '');
    for (const c of h.categories) for (const x of c.checks) out.push(x.label, x.rule, x.note ?? '');
  }
  return out.filter(Boolean);
}
