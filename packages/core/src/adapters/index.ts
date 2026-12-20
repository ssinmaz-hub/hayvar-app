/**
 * Harici veri sağlayıcıları için adaptör arayüzleri.
 *
 * Uygulama bu arayüzlerle konuşur; hangi kaynağın arkada olduğunu bilmez.
 * Her arayüzün üç tür uygulaması vardır:
 *   - Mock*         : fixtures/ altındaki JSON'dan; testler ve geliştirme için
 *   - HayvarApi*    : repodaki Python backend'i (/api) üzerinden; şu an çalışan kaynaklar
 *   - TODO          : henüz bağlanmamış resmî kaynaklar (aşağıda listelendi)
 *
 * Kaynak durumu:
 *   BIST fiyat         : backend (Yahoo, gecikmeli)              ✅  — TODO: lisanslı canlı veri (Borsa İstanbul veri dağıtıcısı)
 *   ABD ETF/hisse fiyat: backend (Yahoo, gecikmeli)              ✅
 *   ABD finansallar    : backend (SEC EDGAR)                     ✅
 *   USD/TRY, EUR/TRY   : backend (Yahoo)                         ✅  — TODO: TCMB EVDS (resmî gösterge kur)
 *   Gram altın         : TODO (XAU/USD × USD/TRY / 31,1035 ile türetilebilir; serbest piyasa fiyatı farklıdır)
 *   TEFAS fon fiyatları: TODO (TEFAS; ağ izni ve kullanım şartı kontrolü gerekli)
 *   KAP bildirimleri   : TODO (KAP; ağ izni ve kullanım şartı kontrolü gerekli)
 *   TÜFE               : TODO (TÜİK / TCMB EVDS)
 *   Politika faizi     : TODO (TCMB EVDS)
 *   Açık bankacılık    : TODO (BKM / ÖHVPS lisanslı sağlayıcı; kullanıcı izni zorunlu)
 */
import type { CorporateEvent, CpiSeries, FxSnapshot, ISODate, NewsItem, PricePoint, Quote } from '../types';

export interface MarketDataProvider {
  readonly name: string;
  getQuotes(instrumentIds: string[]): Promise<Quote[]>;
  getHistory(instrumentId: string, from: ISODate, to?: ISODate): Promise<PricePoint[]>;
}

export interface FxProvider {
  readonly name: string;
  getSnapshot(): Promise<FxSnapshot>;
  getRateOn(base: 'USD' | 'EUR', date: ISODate): Promise<number>;
}

export interface FundProvider {
  readonly name: string;
  /** TEFAS fon kodu -> günlük fiyat */
  getFundQuotes(codes: string[]): Promise<Quote[]>;
  getFundInfo(code: string): Promise<{ code: string; name: string; kind: string; expenseRatio?: number } | null>;
}

export interface DisclosureProvider {
  readonly name: string;
  /** KAP bildirimleri / şirket haberleri. instrumentIds boş olan haberler (makro) her zaman dahildir. */
  getNews(instrumentIds: string[], since: string): Promise<NewsItem[]>;
  getCorporateEvents(instrumentIds: string[], from: ISODate, to: ISODate): Promise<CorporateEvent[]>;
}

export interface MacroProvider {
  readonly name: string;
  getCpi(fromMonth: string): Promise<CpiSeries>;
  getRates(): Promise<Record<string, number>>; // "TCMB_POLICY" -> 0,38
}

export interface Providers {
  market: MarketDataProvider;
  fx: FxProvider;
  funds: FundProvider;
  disclosures: DisclosureProvider;
  macro: MacroProvider;
}

export class NotConnectedError extends Error {
  constructor(provider: string, what: string) {
    super(`${provider}: ${what} henüz bağlanmadı (TODO)`);
  }
}

export * from './mock';
export * from './hayvarApi';
