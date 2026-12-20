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
 *   Çarpanlar          : backend değerleme motoru (SEC + Yahoo)  ✅  — TODO: çeyreklik / son 12 ay finansallar
 *   USD/TRY, EUR/TRY   : backend (Yahoo)                         ✅  — TODO: TCMB EVDS (resmî gösterge kur)
 *   Gram altın         : TODO (XAU/USD × USD/TRY / 31,1035 ile türetilebilir; serbest piyasa fiyatı farklıdır)
 *   TEFAS fon fiyatları: TODO (TEFAS; ağ izni ve kullanım şartı kontrolü gerekli)
 *   KAP bildirimleri   : TODO (KAP; ağ izni ve kullanım şartı kontrolü gerekli)
 *   TÜFE               : TODO (TÜİK / TCMB EVDS)
 *   Politika faizi     : TODO (TCMB EVDS)
 *   Açık bankacılık    : TODO (BKM / ÖHVPS lisanslı sağlayıcı; kullanıcı izni zorunlu)
 */
import type { CorporateEvent, CpiSeries, FxSnapshot, ISODate, NewsItem, PricePoint, Quote } from '../types';
import type { Valuation } from '../valuation';
import type { FairValue, Health } from '../analysis';
import type { AnalystConsensus } from '../analysts';
import type { DividendList } from '../dividends';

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

export interface FundamentalsProvider {
  readonly name: string;
  /** Hisse çarpanları; veri yoksa (ETF, fon, altın) null. Plan kapalıysa FeatureLockedError. */
  getValuation(instrumentId: string): Promise<Valuation | null>;
  /** Adil değer modelleri; plan kapalıysa FeatureLockedError("fair_value"). */
  getFairValue(instrumentId: string): Promise<FairValue | null>;
  /** Finansal sağlık skoru; plan kapalıysa FeatureLockedError("health_score"). */
  getHealth(instrumentId: string): Promise<Health | null>;
  /** Üçüncü taraf analist özeti; veri yoksa null, plan kapalıysa FeatureLockedError("analyst_consensus"). */
  getAnalysts(instrumentId: string): Promise<AnalystConsensus | null>;
  /** BIST temettü listesi; plan kapalıysa FeatureLockedError("dividend_list"). */
  getDividendList(): Promise<DividendList | null>;
}

export interface Providers {
  market: MarketDataProvider;
  fundamentals: FundamentalsProvider;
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

/** Özellik kullanıcının planında kapalı (backend 403). Arayüz "planınızda yok" gösterir. */
export class FeatureLockedError extends Error {
  constructor(public feature: string) {
    super(`Bu özellik planınızda yok: ${feature}`);
  }
}

export * from './mock';
export * from './hayvarApi';
