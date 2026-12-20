/**
 * Ekranların kullandığı tek veri kapısı.
 *
 * EXPO_PUBLIC_API_URL tanımlıysa fiyat ve kurlar Hayvar backend'inden gelir; backend'de henüz
 * olmayan kaynaklar (TEFAS, KAP, TÜFE, faiz) otomatik olarak örnek veriye düşer. Tanımlı değilse
 * her şey örnek veridir ve ekranda "Örnek veri" etiketi görünür.
 *
 * TODO(portföy): Kullanıcının kendi işlemleri şimdilik örnek dosyadan. Sonraki adımda işlem
 * girişi ekranı + secureStorage (KEYS.portfolio) + isteğe bağlı aracı kurum/açık bankacılık
 * içe aktarımı gelecek.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  createHayvarApiProviders, createMockProviders, summarizePortfolio, withFallback,
  type AlertRule, type CorporateEvent, type FxSnapshot, type MockData, type NewsItem, type Portfolio,
  type PortfolioSummary, type PricePoint, type Providers, type Quote, type ViewCurrency,
} from '@hayvar/core';
import portfolioJson from '@hayvar/core/fixtures/portfolio.json';
import marketJson from '@hayvar/core/fixtures/market.json';
import alertsJson from '@hayvar/core/fixtures/alerts.json';
import { log } from './logger';

const API_URL = process.env.EXPO_PUBLIC_API_URL;
const mock = createMockProviders(marketJson as unknown as MockData);
export const providers: Providers = API_URL ? withFallback(createHayvarApiProviders({ baseUrl: API_URL }), mock) : mock;
export const isSampleData = !API_URL;

export interface AppData {
  portfolio: Portfolio;
  quotes: Quote[];
  fx: FxSnapshot;
  cpi: Record<string, number>;
  rates: Record<string, number>;
  events: CorporateEvent[];
  news: NewsItem[];
  history: Map<string, PricePoint[]>;
  alerts: AlertRule[];
  names: Map<string, string>;
}

async function load(): Promise<AppData> {
  const portfolio = portfolioJson as unknown as Portfolio;
  const ids = portfolio.instruments.map((i) => i.id);
  const since = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
  const [quotes, fx, cpi, rates, events, news, ...hist] = await Promise.all([
    providers.market.getQuotes(ids),
    providers.fx.getSnapshot(),
    providers.macro.getCpi('2020-01'),
    providers.macro.getRates(),
    providers.disclosures.getCorporateEvents(ids, since, '2099-12-31'),
    providers.disclosures.getNews(ids, since),
    ...ids.map((id) => providers.market.getHistory(id, since).catch(() => [] as PricePoint[])),
  ]);
  // API'den gelmeyen fiyatları (TEFAS, altın vb.) örnek veriyle tamamla
  const have = new Set(quotes.map((q) => q.instrumentId));
  const fallbackQuotes = API_URL ? (await mock.market.getQuotes(ids)).filter((q) => !have.has(q.instrumentId)) : [];
  return {
    portfolio, quotes: [...quotes, ...fallbackQuotes], fx, cpi, rates, events, news,
    history: new Map(ids.map((id, i) => [id, hist[i] ?? []])),
    alerts: alertsJson as AlertRule[],
    names: new Map(portfolio.instruments.map((i) => [i.id, i.symbol])),
  };
}

export function useAppData() {
  const [data, setData] = useState<AppData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    setLoading(true);
    try { setData(await load()); setError(null); }
    catch (e) { log.error('veri yüklenemedi', { message: String(e) }); setError('Veriler yüklenemedi. Bağlantınızı kontrol edip tekrar deneyin.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return { data, error, loading, refresh };
}

export function summarize(d: AppData, view: ViewCurrency): PortfolioSummary {
  const today = new Date().toISOString().slice(0, 10);
  return summarizePortfolio(d.portfolio, d.quotes, d.fx, { view, today, cpi: d.cpi });
}
