/**
 * Çekirdek veri modelleri.
 *
 * İlkeler:
 *  - Tutarlar her zaman işlemin kendi para biriminde saklanır; işlem anındaki kur da yanına
 *    yazılır. Böylece TL ve USD görünümünde maliyet "tarihî kur" ile, değer "güncel kur" ile
 *    hesaplanır ve kur etkisi doğru ayrışır.
 *  - Tarihler ISO metni (YYYY-MM-DD / tam zaman damgası); saat dilimi Europe/Istanbul varsayılır.
 */

export type Currency = 'TRY' | 'USD' | 'EUR';
export type ViewCurrency = 'TRY' | 'USD';
export type ISODate = string;
export type ISODateTime = string;

// ------------------------------------------------------------------ varlıklar
export type AssetClass =
  | 'bist_equity'   // BIST hissesi
  | 'tefas_fund'    // TEFAS fonu
  | 'us_etf'        // ABD ETF'i
  | 'us_equity'     // ABD hissesi
  | 'gold'          // altın (gram)
  | 'commodity'     // diğer emtia
  | 'cash'          // nakit / vadesiz
  | 'deposit'       // vadeli mevduat
  | 'sukuk'         // kira sertifikası
  | 'bond';         // tahvil/bono

export const ASSET_CLASS_LABEL: Record<AssetClass, string> = {
  bist_equity: 'BIST hisse',
  tefas_fund: 'TEFAS fon',
  us_etf: 'ABD ETF',
  us_equity: 'ABD hisse',
  gold: 'Altın',
  commodity: 'Emtia',
  cash: 'Nakit',
  deposit: 'Mevduat',
  sukuk: 'Kira sertifikası',
  bond: 'Tahvil/Bono',
};

export type FundKind = 'hisse_yogun' | 'para_piyasasi' | 'borclanma' | 'karma' | 'altin' | 'serbest' | 'diger';
export type EtfKind = 'index' | 'leveraged' | 'inverse' | 'thematic' | 'dividend' | 'bond' | 'commodity';

export interface Instrument {
  id: string;                 // benzersiz: "BIST:THYAO", "TEFAS:TTE", "US:QQQ", "XAU:GRAM"
  symbol: string;
  name: string;
  assetClass: AssetClass;
  currency: Currency;         // fiyatın para birimi
  unit?: 'share' | 'unit' | 'gram' | 'ounce';
  fundKind?: FundKind;
  etfKind?: EtfKind;
  leverage?: number;          // kaldıraçlı ETF: 2, 3, -1...
  isin?: string;
}

// ------------------------------------------------------------------ işlemler
export type TransactionType =
  | 'buy' | 'sell'
  | 'dividend'       // temettü (brüt)
  | 'coupon'         // kupon / kira sertifikası getirisi (brüt)
  | 'interest'       // faiz (brüt)
  | 'tax_withheld'   // stopaj kesintisi (pozitif tutar)
  | 'fee'            // işlem dışı komisyon
  | 'custody_fee'    // saklama ücreti
  | 'deposit' | 'withdrawal';

export interface Transaction {
  id: string;
  instrumentId: string;       // nakit hareketlerinde "CASH:TRY" gibi
  type: TransactionType;
  date: ISODate;
  quantity?: number;          // buy/sell
  price?: number;             // buy/sell, işlem para biriminde birim fiyat
  amount?: number;            // gelir/ücret/vergi/nakit hareketi tutarı
  currency: Currency;
  commission?: number;        // buy/sell komisyonu (işlem para biriminde)
  /** İşlem günü: 1 birim `currency` kaç TL */
  fxToTRY: number;
  /** İşlem günü: 1 USD kaç TL (USD görünümü için) */
  usdTRY: number;
  note?: string;
}

export interface Liability {
  id: string;
  name: string;
  kind: 'credit_card' | 'consumer_loan' | 'mortgage' | 'margin' | 'other';
  currency: Currency;
  outstanding: number;
  annualRate?: number;        // 0,45 = %45
  nextPaymentDate?: ISODate;
  nextPaymentAmount?: number;
}

export interface CashBalance {
  id: string;
  name: string;
  currency: Currency;
  amount: number;
  assetClass: 'cash' | 'deposit';
  annualRate?: number;
  maturityDate?: ISODate;
}

export interface Portfolio {
  id: string;
  name: string;
  instruments: Instrument[];
  transactions: Transaction[];
  cash: CashBalance[];
  liabilities: Liability[];
  /** Hedef ağırlıklar (0-1), ağırlık sapması alarmı için. Anahtar: AssetClass veya instrumentId */
  targets?: Record<string, number>;
}

// ------------------------------------------------------------------ piyasa
export interface Quote {
  instrumentId: string;
  price: number;
  currency: Currency;
  asOf: ISODateTime;
  prevClose?: number;
  delayedMinutes?: number;
  source: string;
  /** "last_trade": piyasa fiyatı yok; kullanıcının son alış/satış fiyatı (güncel değildir) */
  kind?: 'market' | 'last_trade';
}

export interface FxSnapshot {
  asOf: ISODateTime;
  /** 1 birim kaç TL. TRY her zaman 1. */
  toTRY: Record<Currency, number>;
  source: string;
}

export interface PricePoint {
  date: ISODate;
  value: number;
}

/** Aylık TÜFE endeksi: { "2024-01": 1984,02, ... } */
export type CpiSeries = Record<string, number>;

// ------------------------------------------------------------------ hesaplanmış görünümler
export interface Lot {
  date: ISODate;
  quantity: number;
  unitCost: number;     // işlem para biriminde, komisyon dahil
  unitCostTRY: number;
  unitCostUSD: number;
}

export interface Position {
  instrumentId: string;
  quantity: number;
  lots: Lot[];
  costNative: number;
  costTRY: number;
  costUSD: number;
  realized: { proceedsTRY: number; costTRY: number; pnlTRY: number; proceedsUSD: number; costUSD: number; pnlUSD: number };
  income: { grossTRY: number; grossUSD: number; taxTRY: number; taxUSD: number };
  fees: { commissionTRY: number; custodyTRY: number; commissionUSD: number; custodyUSD: number };
}

export interface HoldingView {
  instrument: Instrument;
  quantity: number;
  price: number;              // işlem para biriminde
  priceCurrency: Currency;
  marketValue: number;        // görünüm para biriminde
  weight: number;             // brüt varlıklar içindeki pay (0-1)
  cost: number;               // görünüm para biriminde, tarihî kurla
  unrealizedPnl: number;
  unrealizedPct: number | null;
  incomeNet: number;          // alınan temettü/kupon (stopaj sonrası)
  totalReturnPct: number | null;  // (gerçekleşmemiş + gerçekleşen + net gelir - saklama/ücret) / maliyet
  /** Yalnızca yabancı para varlıkta: yerel getiri ve kur katkısı */
  fxBreakdown?: { localReturn: number; fxReturn: number };
  realReturnPct?: number | null;  // TÜFE'ye göre (yalnızca TL görünümünde)
  quoteAsOf: ISODateTime;
  /** Fiyat piyasadan değil son işlemden geldiyse true */
  priceIsLastTrade?: boolean;
}

export interface AllocationSlice {
  key: string;
  label: string;
  value: number;
  weight: number;
}

export interface PortfolioSummary {
  asOf: ISODateTime;
  currency: ViewCurrency;
  grossAssets: number;
  liabilities: number;
  netWorth: number;
  holdings: HoldingView[];
  cash: { item: CashBalance; value: number; weight: number }[];
  allocation: AllocationSlice[];
  totals: {
    cost: number;
    unrealizedPnl: number;
    realizedPnl: number;
    incomeNet: number;
    commission: number;
    custody: number;
    taxWithheld: number;
  };
  warnings: string[];         // eksik fiyat, eski kur vb.
}

// ------------------------------------------------------------------ alarmlar
export type AlertKind =
  | 'price_above' | 'price_below'
  | 'pct_move'               // günlük % hareket
  | 'earnings_date'          // bilanço tarihi yaklaşıyor
  | 'dividend_date'          // hak kullanım / ödeme tarihi
  | 'weight_drift'           // hedef ağırlıktan sapma
  | 'fx_threshold'           // USD/TRY vb. eşik
  | 'rate_threshold'         // politika faizi / mevduat faizi eşiği
  | 'max_drawdown';          // zirveden düşüş eşiği

export interface AlertRule {
  id: string;
  kind: AlertKind;
  /** instrumentId, AssetClass, kur çifti ("USDTRY") veya faiz anahtarı ("TCMB_POLICY") */
  target: string;
  threshold: number;         // fiyat, yüzde (0,05), gün sayısı, faiz (0,40)
  direction?: 'above' | 'below';
  /** weight_drift için hedef ağırlık (0-1) */
  targetWeight?: number;
  /** Tek sefer çal (varsayılan) veya bekleme süresiyle tekrarla */
  repeat?: 'once' | { cooldownHours: number };
  enabled: boolean;
  createdAt: ISODateTime;
  lastFiredAt?: ISODateTime;
}

export interface AlertEvent {
  ruleId: string;
  kind: AlertKind;
  target: string;
  firedAt: ISODateTime;
  title: string;
  body: string;              // compliance denetiminden geçmiş metin
  observed: number;
  threshold: number;
  severity: 'info' | 'warning' | 'critical';
}

export interface CorporateEvent {
  instrumentId: string;
  type: 'earnings' | 'dividend_ex' | 'dividend_pay' | 'coupon_pay' | 'general_assembly';
  date: ISODate;
  amountPerShare?: number;
  currency?: Currency;
  source: SourceRef;
}

// ------------------------------------------------------------------ içerik
export interface SourceRef {
  title: string;
  url: string;
  publisher: string;         // "KAP", "TCMB", "SEC", ...
  publishedAt: ISODateTime;
}

export interface NewsItem {
  id: string;
  instrumentIds: string[];
  headline: string;
  body?: string;
  category: 'kap' | 'earnings' | 'macro' | 'company' | 'fund' | 'other';
  source: SourceRef;
}

/** Açıklanabilir yapay zekâ özeti: her iddia bir kaynağa bağlanır. */
export interface AiSummaryCard {
  id: string;
  title: string;
  bullets: { text: string; sourceIndex: number }[];
  sources: SourceRef[];
  generatedAt: ISODateTime;
  generator: string;          // "rules-v1", "llm:<model>"
  assumptions: string[];
  disclaimer: string;
  /** Metin denetiminden kalan uyarılar; boş değilse kart yayımlanmaz. */
  complianceIssues: ComplianceIssue[];
}

export interface BriefingSection {
  id: 'market' | 'portfolio' | 'calendar' | 'news' | 'alerts';
  title: string;
  lines: string[];
}

export interface Briefing {
  kind: 'morning' | 'evening';
  generatedAt: ISODateTime;
  dataAsOf: ISODateTime;
  readingSeconds: number;
  sections: BriefingSection[];
  sources: SourceRef[];
  disclaimer: string;
}

// ------------------------------------------------------------------ paylaşım
export interface CardMetric {
  label: string;
  value: string;              // önceden biçimlendirilmiş, tutar içermez
  hint?: string;
}

export interface DecisionCard {
  id: string;
  kind: 'holding' | 'portfolio' | 'verification';
  title: string;
  subtitle?: string;
  metrics: CardMetric[];
  allocation?: { label: string; weightText: string; weight: number }[];
  assumptions: string[];
  asOf: ISODateTime;
  dataSources: string[];
  disclaimer: string;
  /** Ekran görüntüsünün denetlenebilmesi için içerik özeti (değiştirilirse eşleşmez). */
  fingerprint: string;
}

export interface ComplianceIssue {
  code: string;
  message: string;
  match: string;
}
