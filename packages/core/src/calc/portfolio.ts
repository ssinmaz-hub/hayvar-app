/**
 * Birleşik portföy ve net değer.
 *
 * Değer: güncel fiyat × güncel kur.  Maliyet: tarihî kur (işlem günündeki).
 * Böylece TL görünümünde USD varlığın kur kazancı, USD görünümünde TL varlığın kur kaybı
 * getiride görünür.
 */
import type {
  AllocationSlice, CpiSeries, Currency, FxSnapshot, HoldingView, ISODate, Instrument, Portfolio,
  PortfolioSummary, Quote, ViewCurrency,
} from '../types';
import { ASSET_CLASS_LABEL } from '../types';
import { buildPositions } from './positions';
import { fxBreakdown, realReturnFromLots } from './returns';

export interface SummarizeOptions {
  view: ViewCurrency;
  today: ISODate;
  cpi?: CpiSeries;            // verilirse TL görünümünde reel getiri hesaplanır
  staleQuoteHours?: number;   // bu kadar eski fiyatlar için uyarı (varsayılan 72)
  nowISO?: string;
}

export function convert(amount: number, from: Currency, to: ViewCurrency, fx: FxSnapshot): number {
  const tr = amount * fx.toTRY[from];
  return to === 'TRY' ? tr : tr / fx.toTRY.USD;
}

export function summarizePortfolio(p: Portfolio, quotes: Quote[], fx: FxSnapshot, opts: SummarizeOptions): PortfolioSummary {
  const { view } = opts;
  const quoteBy = new Map(quotes.map((q) => [q.instrumentId, q]));
  const instBy = new Map<string, Instrument>(p.instruments.map((i) => [i.id, i]));
  const positions = buildPositions(p.transactions);
  const warnings: string[] = [];
  const now = Date.parse(opts.nowISO ?? new Date().toISOString());
  const staleMs = (opts.staleQuoteHours ?? 72) * 3600_000;

  const holdings: Omit<HoldingView, 'weight'>[] = [];
  const totals = { cost: 0, unrealizedPnl: 0, realizedPnl: 0, incomeNet: 0, commission: 0, custody: 0, taxWithheld: 0 };

  for (const pos of positions.values()) {
    const v = view === 'TRY';
    totals.realizedPnl += v ? pos.realized.pnlTRY : pos.realized.pnlUSD;
    totals.incomeNet += v ? pos.income.grossTRY - pos.income.taxTRY : pos.income.grossUSD - pos.income.taxUSD;
    totals.taxWithheld += v ? pos.income.taxTRY : pos.income.taxUSD;
    totals.commission += v ? pos.fees.commissionTRY : pos.fees.commissionUSD;
    totals.custody += v ? pos.fees.custodyTRY : pos.fees.custodyUSD;
    if (pos.quantity <= 1e-9) continue;

    const inst = instBy.get(pos.instrumentId);
    const q = quoteBy.get(pos.instrumentId);
    if (!inst) { warnings.push(`${pos.instrumentId}: varlık tanımı yok`); continue; }
    if (!q) { warnings.push(`${inst.symbol}: fiyat yok, değere katılmadı`); continue; }
    if (now - Date.parse(q.asOf) > staleMs) warnings.push(`${inst.symbol}: fiyat eski (${q.asOf.slice(0, 10)})`);

    const valueNative = pos.quantity * q.price;
    const marketValue = convert(valueNative, q.currency, view, fx);
    const cost = v ? pos.costTRY : pos.costUSD;
    const incomeNet = v ? pos.income.grossTRY - pos.income.taxTRY : pos.income.grossUSD - pos.income.taxUSD;
    const realized = v ? pos.realized.pnlTRY : pos.realized.pnlUSD;
    const realizedCost = v ? pos.realized.costTRY : pos.realized.costUSD;
    const accountFees = v ? pos.fees.custodyTRY : pos.fees.custodyUSD;
    const unrealizedPnl = marketValue - cost;
    const totalBase = cost + realizedCost;

    const h: Omit<HoldingView, 'weight'> = {
      instrument: inst,
      quantity: pos.quantity,
      price: q.price,
      priceCurrency: q.currency,
      marketValue,
      cost,
      unrealizedPnl,
      unrealizedPct: cost > 0 ? unrealizedPnl / cost : null,
      incomeNet,
      totalReturnPct: totalBase > 0 ? (unrealizedPnl + realized + incomeNet - accountFees) / totalBase : null,
      quoteAsOf: q.asOf,
    };
    const viewCcy: Currency = view;
    if (q.currency !== viewCcy && pos.costNative > 0) {
      const b = fxBreakdown(pos.costNative, valueNative, cost, marketValue);
      h.fxBreakdown = { localReturn: b.localReturn, fxReturn: b.fxReturn };
    }
    if (v && opts.cpi) h.realReturnPct = realReturnFromLots(pos.lots, marketValue, opts.cpi, opts.today);
    holdings.push(h);
    totals.cost += cost;
    totals.unrealizedPnl += unrealizedPnl;
  }

  const cashRows = p.cash.map((c) => ({ item: c, value: convert(c.amount, c.currency, view, fx) }));
  const liabilities = p.liabilities.reduce((s, l) => s + convert(l.outstanding, l.currency, view, fx), 0);
  const grossAssets = holdings.reduce((s, h) => s + h.marketValue, 0) + cashRows.reduce((s, c) => s + c.value, 0);
  const w = (x: number) => (grossAssets > 0 ? x / grossAssets : 0);

  const byClass = new Map<string, number>();
  for (const h of holdings) byClass.set(h.instrument.assetClass, (byClass.get(h.instrument.assetClass) ?? 0) + h.marketValue);
  for (const c of cashRows) byClass.set(c.item.assetClass, (byClass.get(c.item.assetClass) ?? 0) + c.value);
  const allocation: AllocationSlice[] = [...byClass.entries()]
    .map(([key, value]) => ({ key, label: ASSET_CLASS_LABEL[key as keyof typeof ASSET_CLASS_LABEL] ?? key, value, weight: w(value) }))
    .sort((a, b) => b.value - a.value);

  const fxAge = now - Date.parse(fx.asOf);
  if (fxAge > staleMs) warnings.push(`Kur verisi eski (${fx.asOf.slice(0, 10)})`);

  return {
    asOf: [fx.asOf, ...quotes.map((q) => q.asOf)].sort()[0]!,  // en eski veri zamanı: dürüst damga
    currency: view,
    grossAssets,
    liabilities,
    netWorth: grossAssets - liabilities,
    holdings: holdings.map((h) => ({ ...h, weight: w(h.marketValue) })).sort((a, b) => b.marketValue - a.marketValue),
    cash: cashRows.map((c) => ({ ...c, weight: w(c.value) })),
    allocation,
    totals,
    warnings,
  };
}

/** Hedef ağırlıklardan sapmalar (yüzde puan). targets anahtarı AssetClass veya instrumentId. */
export function weightDrift(summary: PortfolioSummary, targets: Record<string, number>) {
  return Object.entries(targets).map(([key, target]) => {
    const actual = summary.allocation.find((a) => a.key === key)?.weight
      ?? summary.holdings.find((h) => h.instrument.id === key)?.weight ?? 0;
    return { key, target, actual, drift: actual - target };
  });
}
