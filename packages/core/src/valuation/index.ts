/**
 * Değerleme (çarpanlar) — backend'deki hesaplama motorunun sonucu ve uygulama tarafı yardımcıları.
 *
 * Hesap backend'de yapılır (`backend/app/valuation.py`); burada:
 *   - API yanıtını uygulama tipine çevirme (`parseValuation`)
 *   - değer/durum metni (`valuationText`), girdi metni (`inputText`)
 *   - doğrulama kartına aktarım (`valuationCardFields`)
 * Kural: hesaplanamayan çarpan için sayı gösterilmez; durum ve neden gösterilir.
 */
import type { Currency } from '../types';
import { formatCompact, formatMultiple, formatPercent, formatTRNumber } from '../format';

export type ValuationKey = 'pe' | 'pb' | 'ps' | 'ev_ebitda' | 'net_debt_ebitda' | 'dividend_yield' | 'payout_ratio'
  | 'roe' | 'net_margin' | 'fcf_yield';
export type ValuationStatus = 'ok' | 'negative' | 'not_meaningful' | 'unavailable';

export interface ValuationInputItem {
  label: string;
  value: number | null;
  unit: string;               // para birimi kodu, "adet" veya "kur"
  period?: string | null;
  source?: string | null;
}

export interface ValuationMetric {
  key: ValuationKey;
  label: string;
  unit: 'x' | '%';
  value: number | null;
  status: ValuationStatus;
  formula: string;
  inputs: ValuationInputItem[];
  note?: string | null;
  /** Geçmiş yıl sonu çarpanlarının medyanı (planda açıksa ve en az 3 yıl varsa) */
  median?: { value: number; years: number } | null;
}

export interface ValuationHistoryRow {
  fiscalYear: number;
  periodEnd: string;
  pe: number | null;
  pb: number | null;
  evEbitda: number | null;
  dividendYield: number | null;
}

export interface Valuation {
  symbol: string;
  name?: string | null;
  price: number;
  priceDay: string;
  priceCurrency: Currency;
  reportingCurrency: Currency;
  fiscalYear: number | null;
  basis: string;
  metrics: ValuationMetric[];
  history: ValuationHistoryRow[];
  notes: string[];
  /** Planda kapalı olduğu için gönderilmeyen bölümler (ör. "multiples_history") */
  locked: string[];
  source: string;
}

/** Backend yanıtı (snake_case) -> uygulama tipi */
export function parseValuation(raw: Record<string, any>, source = 'Hayvar API'): Valuation {
  const medians = (raw.medians ?? {}) as Record<string, { value: number; years: number } | null>;
  return {
    symbol: raw.symbol,
    name: raw.name ?? null,
    price: raw.price,
    priceDay: raw.price_day,
    priceCurrency: raw.price_currency,
    reportingCurrency: raw.reporting_currency,
    fiscalYear: raw.fiscal_year ?? null,
    basis: raw.basis ?? '',
    metrics: (raw.metrics ?? []).map((m: Record<string, any>): ValuationMetric => ({
      key: m.key, label: m.label, unit: m.unit, value: m.value, status: m.status, formula: m.formula,
      inputs: m.inputs ?? [], note: m.note ?? null, median: medians[m.key] ?? null,
    })),
    history: (raw.history ?? []).map((h: Record<string, any>): ValuationHistoryRow => ({
      fiscalYear: h.fiscal_year, periodEnd: h.period_end, pe: h.pe, pb: h.pb, evEbitda: h.ev_ebitda, dividendYield: h.dividend_yield,
    })),
    notes: [...(raw.notes ?? []), ...(raw.data_notes ?? [])],
    locked: raw.locked ?? [],
    source,
  };
}

const STATUS_TEXT: Record<Exclude<ValuationStatus, 'ok'>, string> = {
  negative: 'Negatif',
  not_meaningful: 'Anlamlı değil',
  unavailable: 'Hesaplanamadı',
};

export function formatMetricValue(unit: 'x' | '%', v: number | null | undefined): string {
  return unit === 'x' ? formatMultiple(v) : formatPercent(v);
}

/** "12,3x", "%4,1", F/K'da zarar için "Zarar", diğer durumlar için kısa açıklama */
export function valuationText(m: ValuationMetric): string {
  if (m.status === 'ok' && m.value != null) return formatMetricValue(m.unit, m.value);
  if (m.status === 'negative' && m.key === 'pe') return 'Zarar';
  return STATUS_TEXT[m.status === 'ok' ? 'unavailable' : m.status];
}

/** Girdi satırı: "Net kâr · 2,91 Mr USD · 2025 (dönem sonu …) · SEC 10-K" */
export function inputText(i: ValuationInputItem): string {
  let v: string;
  if (i.value == null) v = 'veri yok';
  else if (i.unit === 'adet') v = `${formatCompact(i.value)} adet`;
  else if (i.unit === 'kur') v = formatTRNumber(i.value, { decimals: 4, minDecimals: 2 });
  else if (Math.abs(i.value) >= 1e5) v = `${formatCompact(i.value)} ${i.unit}`;
  else v = `${formatTRNumber(i.value, { decimals: 4, minDecimals: 2 })} ${i.unit}`;
  return [i.label, v, i.period, i.source].filter(Boolean).join(' · ');
}

export function metric(v: Valuation | null | undefined, key: ValuationKey): ValuationMetric | undefined {
  return v?.metrics.find((m) => m.key === key);
}

/** Kartta gösterilecek çarpanlar: yalnızca hesaplanmış olanlar (F/K zararı "Zarar" olarak). */
export function valuationCardFields(v: Valuation): { label: string; value: string; hint?: string }[] {
  const keys: ValuationKey[] = ['pe', 'pb', 'ev_ebitda', 'dividend_yield', 'payout_ratio', 'roe'];
  const out: { label: string; value: string; hint?: string }[] = [];
  for (const k of keys) {
    const m = metric(v, k);
    if (!m) continue;
    const shown = (m.status === 'ok' && m.value != null) || (k === 'pe' && m.status === 'negative');
    if (!shown) continue;
    const hint = m.median ? `${m.median.years} yıl medyanı ${formatMetricValue(m.unit, m.median.value)}` : undefined;
    out.push({ label: m.label, value: valuationText(m), hint });
  }
  return out;
}
