/**
 * Vergi / stopaj BİLGİLENDİRME katmanı. Vergi danışmanlığı değildir.
 *
 * Oranlar Cumhurbaşkanı Kararları ile sık değişir. Her kural:
 *   - yürürlük tarihi (effectiveFrom) ile tutulur; işlem tarihine göre doğru kural seçilir,
 *   - `verifiedAt: null` ise uygulamada "doğrulanmadı" uyarısıyla gösterilir.
 *
 * TODO(vergi): Yayına almadan önce tüm kuralları GİB / Resmî Gazete üzerinden doğrulayıp
 * `verifiedAt` ve `source` alanlarını doldurun. Oranı bilinmeyenler `rate: null` bırakıldı.
 */
import type { AssetClass, FundKind, ISODate } from '../types';

export type IncomeType =
  | 'bist_equity_gain'      // BIST hisse alım-satım kazancı
  | 'bist_dividend'         // BIST temettüsü
  | 'fund_gain'             // TEFAS fon kazancı
  | 'foreign_security_gain' // yurt dışı hisse/ETF kazancı
  | 'foreign_dividend'      // yurt dışı temettü
  | 'sukuk_income'          // kira sertifikası getirisi
  | 'bond_income'           // tahvil/bono faiz/kupon
  | 'deposit_interest';     // mevduat faizi

export interface TaxRule {
  id: string;
  incomeType: IncomeType;
  fundKind?: FundKind;          // yalnızca fon kuralları için
  effectiveFrom: ISODate;
  /** Türkiye'de kesilen stopaj oranı. null = bilinmiyor/doğrulanmadı. */
  rate: number | null;
  /** Yıllık beyanname gerekebilir mi? */
  mayRequireDeclaration: boolean;
  summary: string;
  source: string | null;
  verifiedAt: ISODate | null;
}

export const TAX_RULES: TaxRule[] = [
  {
    id: 'bist_equity_gain_0', incomeType: 'bist_equity_gain', effectiveFrom: '2006-01-01', rate: 0,
    mayRequireDeclaration: false,
    summary: 'BIST\'te işlem gören hisse alım-satım kazancında stopaj oranı %0 (yatırım ortaklıkları hariç).',
    source: null, verifiedAt: null,
  },
  {
    id: 'bist_dividend_15', incomeType: 'bist_dividend', effectiveFrom: '2024-12-23', rate: 0.15,
    mayRequireDeclaration: true,
    summary: 'Tam mükellef şirketlerden dağıtılan temettüde kaynakta stopaj. Brüt temettünün yarısı beyan eşiğini aşarsa beyan gerekebilir.',
    source: null, verifiedAt: null,
  },
  {
    id: 'bist_dividend_10', incomeType: 'bist_dividend', effectiveFrom: '2020-12-22', rate: 0.10,
    mayRequireDeclaration: true, summary: 'Önceki dönem temettü stopajı.', source: null, verifiedAt: null,
  },
  {
    id: 'fund_equity_0', incomeType: 'fund_gain', fundKind: 'hisse_yogun', effectiveFrom: '2006-01-01', rate: 0,
    mayRequireDeclaration: false, summary: 'Hisse senedi yoğun fonlarda kazanç stopajı %0.', source: null, verifiedAt: null,
  },
  {
    id: 'fund_other_todo', incomeType: 'fund_gain', effectiveFrom: '2006-01-01', rate: null,
    mayRequireDeclaration: false,
    summary: 'Diğer fon türlerinde oran fon türüne ve alış tarihine göre değişir; doğrulanmalı.',
    source: null, verifiedAt: null,
  },
  {
    id: 'foreign_gain_declare', incomeType: 'foreign_security_gain', effectiveFrom: '2006-01-01', rate: 0,
    mayRequireDeclaration: true,
    summary: 'Yurt dışı borsalardaki kazançta Türkiye\'de stopaj yoktur; yıllık beyanname ile beyan edilir. Maliyet, Yİ-ÜFE artışı %10\'u aşarsa endekslenebilir.',
    source: null, verifiedAt: null,
  },
  {
    id: 'foreign_dividend_declare', incomeType: 'foreign_dividend', effectiveFrom: '2006-01-01', rate: 0,
    mayRequireDeclaration: true,
    summary: 'Yurt dışı temettüde kaynak ülkede kesinti olabilir (ABD); Türkiye\'de beyan gerekir, yurt dışında ödenen vergi mahsup edilebilir.',
    source: null, verifiedAt: null,
  },
  {
    id: 'sukuk_todo', incomeType: 'sukuk_income', effectiveFrom: '2006-01-01', rate: null,
    mayRequireDeclaration: false, summary: 'Kira sertifikası getirisinde oran ihraççıya ve tarihe göre değişir; doğrulanmalı.',
    source: null, verifiedAt: null,
  },
  {
    id: 'bond_todo', incomeType: 'bond_income', effectiveFrom: '2006-01-01', rate: null,
    mayRequireDeclaration: false, summary: 'Tahvil/bono getirisinde oran ihraç tarihine göre değişir; doğrulanmalı.',
    source: null, verifiedAt: null,
  },
  {
    id: 'deposit_todo', incomeType: 'deposit_interest', effectiveFrom: '2006-01-01', rate: null,
    mayRequireDeclaration: false, summary: 'Mevduat stopajı vadeye göre değişir ve sık güncellenir; doğrulanmalı.',
    source: null, verifiedAt: null,
  },
];

/**
 * Yıllık beyan eşikleri (GVK 86/103). Her yıl değişir.
 * TODO(vergi): Her yıl için resmî tutarları girin. null = bilinmiyor.
 */
export const DECLARATION_THRESHOLDS: Record<number, number | null> = {
  2025: null,
  2026: null,
};

export function findRule(incomeType: IncomeType, date: ISODate, fundKind?: FundKind, rules = TAX_RULES): TaxRule | null {
  const candidates = rules
    .filter((r) => r.incomeType === incomeType && r.effectiveFrom <= date)
    .filter((r) => (r.fundKind ? r.fundKind === fundKind : true))
    .sort((a, b) => Number(Boolean(b.fundKind)) - Number(Boolean(a.fundKind)) || b.effectiveFrom.localeCompare(a.effectiveFrom));
  return candidates[0] ?? null;
}

export interface WithholdingEstimate {
  rule: TaxRule | null;
  gross: number;
  withheld: number | null;
  net: number | null;
  verified: boolean;
  note: string;
}

export function estimateWithholding(incomeType: IncomeType, gross: number, date: ISODate, fundKind?: FundKind): WithholdingEstimate {
  const rule = findRule(incomeType, date, fundKind);
  if (!rule || rule.rate === null) {
    return { rule, gross, withheld: null, net: null, verified: false,
      note: 'Bu gelir türü için oran doğrulanmadı; tahmin gösterilmiyor.' };
  }
  const withheld = gross * rule.rate;
  return { rule, gross, withheld, net: gross - withheld, verified: rule.verifiedAt !== null,
    note: rule.verifiedAt ? rule.summary : `${rule.summary} (Oran doğrulanmadı.)` };
}

export function incomeTypeFor(assetClass: AssetClass, kind: 'gain' | 'income'): IncomeType | null {
  switch (assetClass) {
    case 'bist_equity': return kind === 'gain' ? 'bist_equity_gain' : 'bist_dividend';
    case 'tefas_fund': return 'fund_gain';
    case 'us_etf':
    case 'us_equity': return kind === 'gain' ? 'foreign_security_gain' : 'foreign_dividend';
    case 'sukuk': return 'sukuk_income';
    case 'bond': return 'bond_income';
    case 'deposit': return 'deposit_interest';
    default: return null;
  }
}

/** Yıl içindeki yurt dışı gelirleri ve temettüler için beyan uyarısı (bilgilendirme). */
export function declarationHints(year: number, totalsTRY: Partial<Record<IncomeType, number>>): string[] {
  const hints: string[] = [];
  if ((totalsTRY.foreign_security_gain ?? 0) > 0)
    hints.push(`${year} yılında yurt dışı menkul kıymet kazancınız var; yıllık beyanname gerekebilir.`);
  if ((totalsTRY.foreign_dividend ?? 0) > 0)
    hints.push(`${year} yılında yurt dışı temettü geliriniz var; beyan gerekebilir.`);
  const threshold = DECLARATION_THRESHOLDS[year];
  const div = totalsTRY.bist_dividend ?? 0;
  if (div > 0) {
    if (threshold === null || threshold === undefined) {
      hints.push(`${year} temettü beyan eşiği uygulamada tanımlı değil; brüt temettünüzün yarısını eşikle karşılaştırın.`);
    } else if (div / 2 > threshold) {
      hints.push(`${year} brüt temettünüzün yarısı beyan eşiğini aşıyor olabilir.`);
    }
  }
  return hints;
}
