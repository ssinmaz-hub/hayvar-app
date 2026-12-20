/**
 * Fixture verisiyle çalışan sağlayıcılar. Dosya sistemi kullanmaz (React Native'de de çalışır):
 * veriyi kurucuya JSON olarak verin.
 */
import type { CorporateEvent, CpiSeries, FxSnapshot, ISODate, NewsItem, PricePoint, Quote } from '../types';
import type { DisclosureProvider, FundamentalsProvider, FundProvider, FxProvider, MacroProvider, MarketDataProvider, Providers } from './index';
import { parseValuation, type Valuation } from '../valuation';
import { parseFairValue, parseHealth, type FairValue, type Health } from '../analysis';
import { parseDividendList, type DividendList } from '../dividends';

export interface MockData {
  quotes: Quote[];
  fx: FxSnapshot;
  fxHistory?: Record<string, Record<ISODate, number>>;
  history: Record<string, PricePoint[]>;
  events: CorporateEvent[];
  news: NewsItem[];
  cpi: CpiSeries;
  rates: Record<string, number>;
  funds?: { code: string; name: string; kind: string; expenseRatio?: number }[];
  /** instrumentId -> backend /valuation yanıtı (snake_case) */
  valuations?: Record<string, Record<string, unknown>>;
  fairValues?: Record<string, Record<string, unknown>>;
  health?: Record<string, Record<string, unknown>>;
  /** backend /api/dividends/bist yanıtı (snake_case) */
  dividends?: Record<string, unknown>;
}

export function createMockProviders(d: MockData): Providers {
  const market: MarketDataProvider = {
    name: 'mock',
    async getQuotes(ids) { return d.quotes.filter((q) => ids.includes(q.instrumentId)); },
    async getHistory(id, from, to) {
      return (d.history[id] ?? []).filter((p) => p.date >= from && (!to || p.date <= to));
    },
  };
  const fx: FxProvider = {
    name: 'mock',
    async getSnapshot() { return d.fx; },
    async getRateOn(base, date) {
      const series = d.fxHistory?.[base] ?? {};
      const key = Object.keys(series).filter((k) => k <= date).sort().pop();
      return key ? series[key]! : d.fx.toTRY[base];
    },
  };
  const funds: FundProvider = {
    name: 'mock',
    async getFundQuotes(codes) { return d.quotes.filter((q) => codes.some((c) => q.instrumentId === `TEFAS:${c}`)); },
    async getFundInfo(code) { return d.funds?.find((f) => f.code === code) ?? null; },
  };
  const disclosures: DisclosureProvider = {
    name: 'mock',
    async getNews(ids, since) {
      return d.news.filter((n) => n.source.publishedAt >= since && (ids.length === 0 || n.instrumentIds.length === 0 || n.instrumentIds.some((i) => ids.includes(i))));
    },
    async getCorporateEvents(ids, from, to) {
      return d.events.filter((e) => ids.includes(e.instrumentId) && e.date >= from && e.date <= to);
    },
  };
  const macro: MacroProvider = {
    name: 'mock',
    async getCpi(fromMonth) { return Object.fromEntries(Object.entries(d.cpi).filter(([k]) => k >= fromMonth)); },
    async getRates() { return d.rates; },
  };
  const fundamentals: FundamentalsProvider = {
    name: 'mock',
    async getValuation(id): Promise<Valuation | null> {
      const raw = d.valuations?.[id];
      return raw ? parseValuation(raw, 'Örnek veri') : null;
    },
    async getFairValue(id): Promise<FairValue | null> {
      const raw = d.fairValues?.[id];
      return raw ? parseFairValue(raw, 'Örnek veri') : null;
    },
    async getHealth(id): Promise<Health | null> {
      const raw = d.health?.[id];
      return raw ? parseHealth(raw, 'Örnek veri') : null;
    },
    // Analist görüşü örnek veride yoktur: gerçek şirketler için uydurma analist notu gösterilmez.
    async getAnalysts() { return null; },
    async getDividendList(): Promise<DividendList | null> { return d.dividends ? parseDividendList(d.dividends as Record<string, unknown>) : null; },
  };
  return { market, fundamentals, fx, funds, disclosures, macro };
}
