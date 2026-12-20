/**
 * Ekranların kullandığı veri kapısı.
 *
 * Portföy: cihazda şifreli depodan (portfolioStore). Kayıt yoksa örnek portföy gösterilir ve
 *   kullanıcı "kendi portföyümü başlat" ile boş bir portföye geçer. Her değişiklik önce çekirdek
 *   defterde doğrulanır (ör. eldekinden fazla satış), sonra kaydedilir.
 * Piyasa: EXPO_PUBLIC_API_URL tanımlıysa fiyat ve kurlar Hayvar backend'inden gelir; backend'de
 *   olmayan kaynaklar (TEFAS, KAP, TÜFE, faiz) örnek veriye düşer. Portföydeki varlıklar
 *   değiştikçe fiyatlar yeniden çekilir.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  createHayvarApiProviders, createMockProviders, emptyPortfolio, lastTradeQuotes, summarizePortfolio, withFallback,
  type AlertRule, type CorporateEvent, type CpiSeries, type FxSnapshot, type MockData, type NewsItem, type Portfolio,
  type PortfolioSummary, type PricePoint, type Providers, type Quote, type ViewCurrency,
} from '@hayvar/core';
import samplePortfolioJson from '@hayvar/core/fixtures/portfolio.json';
import marketJson from '@hayvar/core/fixtures/market.json';
import alertsJson from '@hayvar/core/fixtures/alerts.json';
import dividendsJson from '@hayvar/core/fixtures/dividends.json';
import { log } from './logger';
import { loadPortfolio, savePortfolio, storageAvailable, storageMode, wipePortfolio, type StorageMode } from './portfolioStore';

const API_URL = process.env.EXPO_PUBLIC_API_URL;
const mock = createMockProviders({ ...(marketJson as unknown as MockData), dividends: dividendsJson as unknown as Record<string, unknown> });
// Test ortamı: giriş sistemi gelene kadar plan, backend'deki kullanıcı kimliğiyle seçilir (X-User-Id).
const USER_ID = process.env.EXPO_PUBLIC_USER_ID;
const apiHeaders = (): Record<string, string> => (USER_ID ? { 'X-User-Id': USER_ID } : {});
export const providers: Providers = API_URL
  ? withFallback(createHayvarApiProviders({ baseUrl: API_URL, headers: apiHeaders }), mock) : mock;
/** Piyasa verisi örnek mi (backend bağlı değil)? */
export const isMockMarket = !API_URL;
export { storageAvailable, type StorageMode };

const SAMPLE = samplePortfolioJson as unknown as Portfolio;

// ------------------------------------------------------------------ portföy
export interface PortfolioState {
  portfolio: Portfolio;
  isSample: boolean;
  ready: boolean;
  error: string | null;
  /** Değişikliği uygular ve kaydeder. Çekirdek doğrulaması hata fırlatırsa kayıt yapılmaz. */
  apply: (fn: (p: Portfolio) => Portfolio) => Promise<void>;
  startOwn: () => Promise<void>;
  wipe: () => Promise<void>;
  /** Yedekten gelen (doğrulanmış) portföyü mevcut verinin yerine koyar ve kaydeder. */
  restore: (p: Portfolio) => Promise<void>;
  /** Veriler nerede tutuluyor; null = henüz bilinmiyor */
  storage: StorageMode | null;
}

export function usePortfolioState(): PortfolioState {
  const [portfolio, setPortfolio] = useState<Portfolio>(SAMPLE);
  const [isSample, setIsSample] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [storage, setStorage] = useState<StorageMode | null>(null);

  useEffect(() => { storageMode().then(setStorage).catch(() => setStorage('memory')); }, []);
  useEffect(() => {
    loadPortfolio()
      .then((rec) => { if (rec) { setPortfolio(rec.portfolio); setIsSample(false); } })
      .catch((e) => { log.error('portföy yüklenemedi', { message: String(e) }); setError(e instanceof Error ? e.message : 'Portföy yüklenemedi.'); })
      .finally(() => setReady(true));
  }, []);

  const apply = useCallback(async (fn: (p: Portfolio) => Portfolio) => {
    // Örnek portföy üzerinde değişiklik yapılırsa önce kullanıcının kendi portföyüne geçilir.
    const base = isSample ? emptyPortfolio() : portfolio;
    const next = fn(base);            // LedgerError burada fırlar; çağıran gösterir
    await savePortfolio(next);
    setPortfolio(next);
    setIsSample(false);
  }, [portfolio, isSample]);

  const startOwn = useCallback(async () => {
    const p = emptyPortfolio();
    await savePortfolio(p);
    setPortfolio(p);
    setIsSample(false);
  }, []);

  const wipe = useCallback(async () => {
    await wipePortfolio();
    setPortfolio(SAMPLE);
    setIsSample(true);
  }, []);

  const restore = useCallback(async (p: Portfolio) => {
    await savePortfolio(p);
    setPortfolio(p);
    setIsSample(false);
    setError(null);
  }, []);

  return { portfolio, isSample, ready, error, apply, startOwn, wipe, restore, storage };
}

// ------------------------------------------------------------------ piyasa
export interface MarketData {
  quotes: Quote[];
  fx: FxSnapshot;
  cpi: CpiSeries;
  rates: Record<string, number>;
  events: CorporateEvent[];
  news: NewsItem[];
  history: Map<string, PricePoint[]>;
}

async function loadMarket(ids: string[]): Promise<MarketData> {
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
  // Backend'den gelmeyen fiyatları (TEFAS, altın vb.) örnek veriyle tamamla
  const have = new Set(quotes.map((q) => q.instrumentId));
  const fallbackQuotes = API_URL ? (await mock.market.getQuotes(ids)).filter((q) => !have.has(q.instrumentId)) : [];
  return { quotes: [...quotes, ...fallbackQuotes], fx, cpi, rates, events, news, history: new Map(ids.map((id, i) => [id, hist[i] ?? []])) };
}

export function useMarketData(instrumentIds: string[]) {
  const key = [...instrumentIds].sort().join(',');
  const [data, setData] = useState<MarketData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    setLoading(true);
    try { setData(await loadMarket(key ? key.split(',') : [])); setError(null); }
    catch (e) { log.error('piyasa verisi yüklenemedi', { message: String(e) }); setError('Veriler yüklenemedi. Bağlantınızı kontrol edip tekrar deneyin.'); }
    finally { setLoading(false); }
  }, [key]);
  useEffect(() => { void refresh(); }, [refresh]);
  return { data, error, loading, refresh };
}

// ------------------------------------------------------------------ birleşik görünüm
export interface AppData extends MarketData {
  portfolio: Portfolio;
  isSample: boolean;
  alerts: AlertRule[];
  names: Map<string, string>;
}

export function useAppData(pf: PortfolioState) {
  const ids = useMemo(() => pf.portfolio.instruments.map((i) => i.id), [pf.portfolio.instruments]);
  const market = useMarketData(ids);
  const data: AppData | null = useMemo(() => (market.data ? {
    ...market.data,
    // Piyasa fiyatı olmayan varlıklarda son işlem fiyatı (etiketli; özet uyarı üretir)
    quotes: [...market.data.quotes, ...lastTradeQuotes(pf.portfolio, market.data.quotes.map((q) => q.instrumentId))],
    portfolio: pf.portfolio,
    isSample: pf.isSample,
    // TODO(alarm): kullanıcı alarmları şifreli depoya taşınacak; şimdilik örnek kurallar yalnızca örnek portföyde.
    alerts: pf.isSample ? (alertsJson as AlertRule[]) : [],
    names: new Map(pf.portfolio.instruments.map((i) => [i.id, i.symbol])),
  } : null), [market.data, pf.portfolio, pf.isSample]);
  return { data, error: market.error ?? pf.error, loading: market.loading || !pf.ready, refresh: market.refresh };
}

export function summarize(d: AppData, view: ViewCurrency): PortfolioSummary {
  const today = new Date().toISOString().slice(0, 10);
  return summarizePortfolio(d.portfolio, d.quotes, d.fx, { view, today, cpi: d.cpi });
}
