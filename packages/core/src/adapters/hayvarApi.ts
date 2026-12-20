/**
 * Repodaki Python backend'i (FastAPI) kullanan sağlayıcılar.
 *   instrumentId biçimi: "BIST:THYAO" -> backend sembolü "THYAO", "US:QQQ" -> "QQQ"
 * Backend'de olmayan kaynaklar (TEFAS, KAP, TÜFE, faiz) NotConnectedError fırlatır.
 */
import type { Currency, FxSnapshot, PricePoint, Quote } from '../types';
import { parseValuation } from '../valuation';
import { parseFairValue, parseHealth } from '../analysis';
import { parseAnalysts } from '../analysts';
import { parseDividendList } from '../dividends';
import { FeatureLockedError, NotConnectedError, type DisclosureProvider, type FundamentalsProvider, type FundProvider, type FxProvider, type MacroProvider, type MarketDataProvider, type Providers } from './index';

export interface HayvarApiOptions {
  baseUrl: string;                       // "https://api.hayvar.app" veya "http://10.0.2.2:8000"
  fetchFn?: typeof fetch;
  /** Oturum başlıkları (ör. Authorization). Loglanmaz. */
  headers?: () => Record<string, string>;
}

const toSymbol = (instrumentId: string) => instrumentId.split(':').pop()!;

export function createHayvarApiProviders(o: HayvarApiOptions): Providers {
  const f = o.fetchFn ?? fetch;
  const get = async <T>(path: string): Promise<T> => {
    const r = await f(`${o.baseUrl}${path}`, { headers: { Accept: 'application/json', ...(o.headers?.() ?? {}) } });
    if (!r.ok) throw new Error(`Hayvar API ${r.status} ${path.split('?')[0]}`);
    return (await r.json()) as T;
  };

  const market: MarketDataProvider = {
    name: 'hayvar-api',
    async getQuotes(ids) {
      const rows = await Promise.all(ids.filter((id) => !id.startsWith('TEFAS:') && !id.startsWith('CASH:')).map(async (id) => {
        try {
          const s = await get<{ price: number | null; price_date: string | null; price_currency: Currency }>(`/api/securities/${encodeURIComponent(toSymbol(id))}`);
          if (s.price == null || !s.price_date) return null;
          const hist = await get<{ day: string; close: number }[]>(`/api/securities/${encodeURIComponent(toSymbol(id))}/prices?start=${dateMinusDays(s.price_date, 10)}`);
          const prev = hist.length >= 2 ? hist[hist.length - 2]!.close : undefined;
          const q: Quote = { instrumentId: id, price: s.price, currency: s.price_currency, asOf: `${s.price_date}T15:00:00Z`,
            prevClose: prev, delayedMinutes: 15, source: 'Yahoo (Hayvar API)' };
          return q;
        } catch {
          return null;  // tek bir hissenin hatası tüm ekranı düşürmesin; summary uyarı üretir
        }
      }));
      return rows.filter((q): q is Quote => q !== null);
    },
    async getHistory(id, from, to) {
      const rows = await get<{ day: string; close: number; adj_close: number | null }[]>(
        `/api/securities/${encodeURIComponent(toSymbol(id))}/prices?start=${from}`);
      return rows.filter((r) => !to || r.day <= to).map((r): PricePoint => ({ date: r.day, value: r.adj_close ?? r.close }));
    },
  };

  const fx: FxProvider = {
    name: 'hayvar-api',
    async getSnapshot() {
      const r = await get<{ day: string; rates: Record<string, number> }>('/api/fx/latest');
      const snap: FxSnapshot = { asOf: `${r.day}T15:00:00Z`, toTRY: { TRY: 1, USD: r.rates.USD!, EUR: r.rates.EUR! }, source: 'Yahoo (Hayvar API)' };
      return snap;
    },
    async getRateOn(base, date) {
      const r = await get<{ rate: number }>(`/api/fx/${base}/${date}`);
      return r.rate;
    },
  };

  /** Hisse analiz uçları: fon/altın/nakit için null, 404 null, 403 FeatureLockedError. */
  async function securityGet<T>(id: string, path: string, feature: string, parse: (raw: Record<string, unknown>) => T): Promise<T | null> {
    const [prefix] = id.split(':');
    if (prefix !== 'BIST' && prefix !== 'US') return null;
    const r = await f(`${o.baseUrl}/api/securities/${encodeURIComponent(toSymbol(id))}/${path}`,
      { headers: { Accept: 'application/json', ...(o.headers?.() ?? {}) } });
    if (r.status === 404) return null;
    if (r.status === 403) throw new FeatureLockedError(feature);
    if (!r.ok) throw new Error(`Hayvar API ${r.status} /${path}`);
    return parse((await r.json()) as Record<string, unknown>);
  }
  const SRC = 'SEC EDGAR · Yahoo Finance (Hayvar API)';
  const fundamentals: FundamentalsProvider = {
    name: 'hayvar-api',
    getValuation: (id) => securityGet(id, 'valuation', 'multiples', (raw) => parseValuation(raw, SRC)),
    getFairValue: (id) => securityGet(id, 'fair-value', 'fair_value', (raw) => parseFairValue(raw, SRC)),
    getHealth: (id) => securityGet(id, 'health', 'health_score', (raw) => parseHealth(raw, SRC)),
    getAnalysts: (id) => securityGet(id, 'analysts', 'analyst_consensus', (raw) => parseAnalysts(raw)),
    async getDividendList() {
      const r = await f(`${o.baseUrl}/api/dividends/bist`, { headers: { Accept: 'application/json', ...(o.headers?.() ?? {}) } });
      if (r.status === 403) throw new FeatureLockedError('dividend_list');
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`Hayvar API ${r.status} /dividends`);
      return parseDividendList((await r.json()) as Record<string, unknown>);
    },
  };

  const notYet = (p: string, w: string) => async () => { throw new NotConnectedError(p, w); };
  // TODO(tefas): TEFAS fon fiyatı ve bilgisi backend'e eklenecek.
  const funds: FundProvider = { name: 'hayvar-api', getFundQuotes: notYet('TEFAS', 'fon fiyatları'), getFundInfo: notYet('TEFAS', 'fon bilgisi') };
  // TODO(kap): KAP bildirimleri ve kurumsal takvim backend'e eklenecek.
  const disclosures: DisclosureProvider = { name: 'hayvar-api', getNews: notYet('KAP', 'bildirimler'), getCorporateEvents: notYet('KAP', 'kurumsal takvim') };
  // TODO(evds): TÜFE ve politika faizi TCMB EVDS'den (API anahtarı gerekir).
  const macro: MacroProvider = { name: 'hayvar-api', getCpi: notYet('TCMB EVDS', 'TÜFE'), getRates: notYet('TCMB EVDS', 'faiz') };

  return { market, fundamentals, fx, funds, disclosures, macro };
}

function dateMinusDays(d: string, n: number): string {
  return new Date(Date.parse(d) - n * 86_400_000).toISOString().slice(0, 10);
}

/** Bir kaynağı bağlı olana, olmayanı yedeğe yönlendirir (ör. KAP yokken mock). */
export function withFallback(primary: Providers, fallback: Providers): Providers {
  const wrap = <T extends object>(p: T, fb: T): T =>
    new Proxy(p, {
      get(target, key) {
        const v = (target as Record<string | symbol, unknown>)[key];
        if (typeof v !== 'function') return v;
        return async (...args: unknown[]) => {
          try { return await (v as (...a: unknown[]) => Promise<unknown>).apply(target, args); }
          catch (e) {
            if (e instanceof NotConnectedError) return (fb as Record<string | symbol, (...a: unknown[]) => Promise<unknown>>)[key]!(...args);
            throw e;
          }
        };
      },
    });
  return {
    market: wrap(primary.market, fallback.market), fundamentals: wrap(primary.fundamentals, fallback.fundamentals), fx: wrap(primary.fx, fallback.fx),
    funds: wrap(primary.funds, fallback.funds), disclosures: wrap(primary.disclosures, fallback.disclosures),
    macro: wrap(primary.macro, fallback.macro),
  };
}
