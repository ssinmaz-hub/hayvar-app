/**
 * Paylaşılabilir karar kartları ve "Veride doğrulama" kartı.
 *
 * Kural: kartta mutlak tutar ASLA yer almaz; yalnızca oran, çarpan, düşüş ve dağılım.
 * `assertNoAmounts` kartı yayımlamadan önce metinleri tarar; tutara benzeyen bir şey
 * bulursa kart üretilmez. Her kart veri zamanı, varsayımlar ve uyarı taşır; `fingerprint`
 * ile ekran görüntüsünün sonradan değiştirilip değiştirilmediği denetlenebilir.
 */
import type { AssetClass, CardMetric, DecisionCard, PortfolioSummary, PricePoint } from '../types';
import { ASSET_CLASS_LABEL } from '../types';
import { formatMultiple, formatPercent, formatTRDate } from '../format';
import { maxDrawdown } from '../calc';
import { assertCompliant, DISCLAIMER_SHORT } from '../compliance';
import { valuationCardFields, type Valuation } from '../valuation';

const AMOUNT_RE = /[₺$€]\s?\d|\d[\d.,]*\s?(TL|TRY|USD|EUR|dolar|lira)\b|\d{1,3}(\.\d{3}){1,}(,\d+)?(?!\s*x)/iu;

export class CardPrivacyError extends Error {}

export function assertNoAmounts(card: Pick<DecisionCard, 'title' | 'subtitle' | 'metrics' | 'allocation' | 'assumptions'>): void {
  const texts = [card.title, card.subtitle ?? '', ...card.metrics.flatMap((m) => [m.label, m.value, m.hint ?? '']),
    ...(card.allocation ?? []).flatMap((a) => [a.label, a.weightText]), ...card.assumptions];
  const bad = texts.find((t) => AMOUNT_RE.test(t));
  if (bad) throw new CardPrivacyError(`Kart tutar içeriyor olabilir: "${bad}"`);
}

/** Basit ve kararlı içerik özeti (FNV-1a). Güvenlik amaçlı değil, değişiklik tespiti içindir. */
export function fingerprint(obj: unknown): string {
  const s = JSON.stringify(obj);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function finalize(card: Omit<DecisionCard, 'fingerprint' | 'disclaimer'>): DecisionCard {
  assertNoAmounts(card);
  assertCompliant(card.title, card.subtitle ?? '', ...card.metrics.map((m) => `${m.label} ${m.value} ${m.hint ?? ''}`));
  const withDisc = { ...card, disclaimer: DISCLAIMER_SHORT };
  return { ...withDisc, fingerprint: fingerprint(withDisc) };
}

// ------------------------------------------------------------------ portföy kartı
export function portfolioCard(summary: PortfolioSummary, opts: { title?: string; history?: PricePoint[]; id?: string } = {}): DecisionCard {
  const metrics: CardMetric[] = [];
  const t = summary.totals;
  if (t.cost > 0) metrics.push({ label: 'Gerçekleşmemiş getiri', value: formatPercent(t.unrealizedPnl / t.cost, { sign: true }), hint: `${summary.currency} bazında, maliyete göre` });
  const debtRatio = summary.grossAssets > 0 ? summary.liabilities / summary.grossAssets : 0;
  metrics.push({ label: 'Borç / varlık', value: formatPercent(debtRatio) });
  metrics.push({ label: 'Varlık sayısı', value: String(summary.holdings.length + summary.cash.length) });
  if (opts.history?.length) {
    const dd = maxDrawdown(opts.history);
    metrics.push({ label: 'En büyük düşüş', value: formatPercent(dd.maxDrawdown), hint: dd.peakDate ? `${formatTRDate(dd.peakDate)} zirvesinden` : undefined });
  }
  const fxShare = summary.holdings.filter((h) => h.priceCurrency !== 'TRY').reduce((s, h) => s + h.weight, 0)
    + summary.cash.filter((c) => c.item.currency !== 'TRY').reduce((s, c) => s + c.weight, 0);
  metrics.push({ label: 'Döviz cinsi varlık payı', value: formatPercent(fxShare) });

  return finalize({
    id: opts.id ?? `pf-${summary.asOf}`,
    kind: 'portfolio',
    title: opts.title ?? 'Portföy dağılımım',
    metrics,
    allocation: summary.allocation.map((a) => ({ label: a.label, weight: a.weight, weightText: formatPercent(a.weight) })),
    assumptions: ['Getiriler maliyet bazlıdır, komisyon dahildir.', 'Tutarlar gizlenmiştir.'],
    asOf: summary.asOf,
    dataSources: ['Hayvar portföy hesaplaması'],
  });
}

// ------------------------------------------------------------------ doğrulama kartı
export interface VerificationInput {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  asOf: string;
  history: PricePoint[];
  pe?: number | null;              // F/K
  pb?: number | null;              // PD/DD
  evEbitda?: number | null;
  dividendYield?: number | null;   // temettü verimi
  payoutRatio?: number | null;     // dağıtım oranı
  expenseRatio?: number | null;    // fon/ETF yönetim ücreti
  leverage?: number | null;
  /** Backend değerleme motorunun sonucu; verilirse yukarıdaki tekil çarpanların yerine geçer. */
  valuation?: Valuation | null;
  sources: string[];
}

export function verificationCard(v: VerificationInput): DecisionCard {
  const dd = maxDrawdown(v.history);
  const first = v.history[0], last = v.history[v.history.length - 1];
  const metrics: CardMetric[] = [];
  const push = (label: string, value: string | null, hint?: string) => { if (value && value !== '–') metrics.push({ label, value, hint }); };
  if (v.valuation) {
    for (const f of valuationCardFields(v.valuation)) push(f.label, f.value, f.hint);
  } else {
    push('F/K', v.pe != null && v.pe > 0 ? formatMultiple(v.pe) : v.pe != null ? 'Zarar' : null);
    push('PD/DD', v.pb != null ? formatMultiple(v.pb) : null);
    push('FD/FAVÖK', v.evEbitda != null ? formatMultiple(v.evEbitda) : null);
    push('Temettü verimi', v.dividendYield != null ? formatPercent(v.dividendYield) : null);
    push('Dağıtım oranı', v.payoutRatio != null ? formatPercent(v.payoutRatio) : null);
  }
  push('Yönetim ücreti', v.expenseRatio != null ? formatPercent(v.expenseRatio, { decimals: 2 }) : null);
  push('Kaldıraç', v.leverage ? `${v.leverage}x` : null, v.leverage && Math.abs(v.leverage) > 1 ? 'Günlük yeniden dengelenir; uzun vadede getirisi endeksin katı olmayabilir' : undefined);
  if (first && last) push('Dönem getirisi', formatPercent(last.value / first.value - 1, { sign: true }), `${formatTRDate(first.date)} – ${formatTRDate(last.date)}`);
  if (v.history.length >= 2) {   // fiyat geçmişi yoksa "%0" düşüş yanıltıcı olur
    push('En büyük düşüş', formatPercent(dd.maxDrawdown), dd.peakDate && dd.troughDate ? `${formatTRDate(dd.peakDate)} → ${formatTRDate(dd.troughDate)}` : undefined);
    push('Zirveye uzaklık', formatPercent(dd.currentDrawdown));
  }

  return finalize({
    id: `verify-${v.symbol}-${v.asOf.slice(0, 10)}`,
    kind: 'verification',
    title: `${v.symbol} · Veride doğrulama`,
    subtitle: `${v.name} · ${ASSET_CLASS_LABEL[v.assetClass]}`,
    metrics,
    assumptions: [
      v.valuation?.fiscalYear
        ? `Çarpanlar ${v.valuation.fiscalYear} yıllık raporu ve ${formatTRDate(v.valuation.priceDay)} fiyatıyla; temettü verimi son 12 ay.`
        : 'Çarpanlar son yıllık rapora dayanır; temettü verimi son 12 ay.',
      'Düşüş, kapanış fiyatlarıyla ölçülür; temettü düzeltmesi kaynağa bağlıdır.',
    ],
    asOf: v.asOf,
    dataSources: v.valuation ? [...v.sources, v.valuation.source] : v.sources,
  });
}
