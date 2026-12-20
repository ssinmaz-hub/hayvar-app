/**
 * İşlem defteri: kullanıcının girdiği/aktardığı işlemleri doğrular ve portföye uygular.
 *
 * Tüm değişiklikler saf fonksiyondur (yeni Portfolio döndürür). Her değişiklikten sonra
 * pozisyonlar baştan hesaplanır; geçmişin herhangi bir anında eldekinden fazla satış
 * oluşuyorsa değişiklik reddedilir. Bu, bir alışı silmenin sonraki satışı dayanaksız
 * bırakmasını da yakalar.
 */
import type { AssetClass, Currency, ISODate, Instrument, Portfolio, Transaction, TransactionType } from '../types';
import { buildPositions, TransactionError } from '../calc/positions';
import { formatTRDate } from '../format';
import type { FxProvider } from '../adapters';

export const TRADE_TYPES: TransactionType[] = ['buy', 'sell'];
export const AMOUNT_TYPES: TransactionType[] = ['dividend', 'coupon', 'interest', 'tax_withheld', 'fee', 'custody_fee', 'deposit', 'withdrawal'];

export const TYPE_LABEL: Record<TransactionType, string> = {
  buy: 'Alış', sell: 'Satış', dividend: 'Temettü', coupon: 'Kupon / kira getirisi', interest: 'Faiz',
  tax_withheld: 'Stopaj', fee: 'Ücret / masraf', custody_fee: 'Saklama ücreti', deposit: 'Para yatırma', withdrawal: 'Para çekme',
};

/** Formdan veya CSV'den gelen, henüz kur bilgisi eksik olabilecek işlem. */
export interface TransactionDraft {
  type: TransactionType;
  instrumentId: string;
  date: ISODate;
  quantity?: number;
  price?: number;
  amount?: number;
  commission?: number;
  currency: Currency;
  fxToTRY?: number;
  usdTRY?: number;
  note?: string;
}

export interface FieldError {
  field: keyof TransactionDraft | 'instrument';
  message: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(d: string): boolean {
  if (!ISO_DATE.test(d)) return false;
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}

/** Alan bazlı doğrulama. Boş liste = geçerli. Kur alanları `requireFx` ile zorunlu olur. */
export function validateDraft(d: TransactionDraft, opts: { today: ISODate; instrument?: Instrument; requireFx?: boolean }): FieldError[] {
  const e: FieldError[] = [];
  const pos = (v: number | undefined) => v !== undefined && Number.isFinite(v) && v > 0;

  if (!d.instrumentId) e.push({ field: 'instrument', message: 'Varlık seçin.' });
  if (!validDate(d.date)) e.push({ field: 'date', message: 'Geçerli bir tarih girin (GG.AA.YYYY).' });
  else if (d.date > opts.today) e.push({ field: 'date', message: 'İleri tarihli işlem girilemez.' });

  if (TRADE_TYPES.includes(d.type)) {
    if (!pos(d.quantity)) e.push({ field: 'quantity', message: 'Adet sıfırdan büyük olmalı.' });
    if (!pos(d.price)) e.push({ field: 'price', message: 'Fiyat sıfırdan büyük olmalı.' });
    if (d.commission !== undefined && (!Number.isFinite(d.commission) || d.commission < 0))
      e.push({ field: 'commission', message: 'Komisyon negatif olamaz.' });
    if (opts.instrument && opts.instrument.currency !== d.currency)
      e.push({ field: 'currency', message: `${opts.instrument.symbol} ${opts.instrument.currency} ile işlem görür.` });
  } else if (!pos(d.amount)) {
    e.push({ field: 'amount', message: 'Tutar sıfırdan büyük olmalı.' });
  }

  if (opts.requireFx) {
    if (d.currency !== 'TRY' && !pos(d.fxToTRY)) e.push({ field: 'fxToTRY', message: `${d.currency}/TRY kuru gerekli.` });
    if (!pos(d.usdTRY)) e.push({ field: 'usdTRY', message: 'USD/TRY kuru gerekli.' });
  }
  return e;
}

/** İşlem gününün kurlarını sağlayıcıdan doldurur (elle girilmişse dokunmaz). */
export async function fillFx(d: TransactionDraft, fx: Pick<FxProvider, 'getRateOn'>): Promise<TransactionDraft> {
  const usdTRY = d.usdTRY ?? (await fx.getRateOn('USD', d.date));
  const fxToTRY = d.fxToTRY ?? (d.currency === 'TRY' ? 1 : d.currency === 'USD' ? usdTRY : await fx.getRateOn(d.currency, d.date));
  return { ...d, usdTRY, fxToTRY };
}

let seq = 0;
export function newTransactionId(): string {
  seq = (seq + 1) % 1_000_000;
  return `tx-${Date.now().toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function draftToTransaction(d: TransactionDraft, id = newTransactionId()): Transaction {
  if (d.fxToTRY === undefined || d.usdTRY === undefined) throw new LedgerError('Kur bilgisi eksik.');
  const t: Transaction = { id, instrumentId: d.instrumentId, type: d.type, date: d.date, currency: d.currency,
    fxToTRY: d.fxToTRY, usdTRY: d.usdTRY };
  if (TRADE_TYPES.includes(d.type)) {
    t.quantity = d.quantity;
    t.price = d.price;
    if (d.commission) t.commission = d.commission;
  } else {
    t.amount = d.amount;
  }
  if (d.note) t.note = d.note.slice(0, 200);
  return t;
}

export class LedgerError extends Error {
  constructor(message: string, public transactionId?: string) { super(message); }
}

function check(p: Portfolio): Portfolio {
  try {
    buildPositions(p.transactions);
  } catch (err) {
    if (err instanceof TransactionError) {
      const id = err.message.split(':')[0];
      const t = p.transactions.find((x) => x.id === id);
      const inst = p.instruments.find((i) => i.id === t?.instrumentId);
      throw new LedgerError(
        t ? `${formatTRDate(t.date)} tarihli ${inst?.symbol ?? t.instrumentId} satışı, o tarihte eldeki adedi aşıyor.` : err.message, id);
    }
    throw err;
  }
  return p;
}

export function addTransactions(p: Portfolio, txs: Transaction[]): Portfolio {
  const ids = new Set(p.transactions.map((t) => t.id));
  for (const t of txs) {
    if (ids.has(t.id)) throw new LedgerError('Aynı kimlikli işlem zaten var.', t.id);
    if (!p.instruments.some((i) => i.id === t.instrumentId)) throw new LedgerError(`Tanımsız varlık: ${t.instrumentId}`, t.id);
    ids.add(t.id);
  }
  return check({ ...p, transactions: [...p.transactions, ...txs] });
}

export const addTransaction = (p: Portfolio, t: Transaction) => addTransactions(p, [t]);

export function updateTransaction(p: Portfolio, t: Transaction): Portfolio {
  if (!p.transactions.some((x) => x.id === t.id)) throw new LedgerError('İşlem bulunamadı.', t.id);
  return check({ ...p, transactions: p.transactions.map((x) => (x.id === t.id ? t : x)) });
}

export function deleteTransaction(p: Portfolio, id: string): Portfolio {
  const next = { ...p, transactions: p.transactions.filter((x) => x.id !== id) };
  try {
    return check(next);
  } catch (e) {
    if (e instanceof LedgerError) throw new LedgerError(`Bu işlem silinemez: ${e.message}`, id);
    throw e;
  }
}

/** Mükerrer tespiti için içerik anahtarı (kimlikten bağımsız). */
export function transactionKey(t: Pick<Transaction, 'instrumentId' | 'type' | 'date' | 'quantity' | 'price' | 'amount'>): string {
  const r = (n?: number) => (n === undefined ? '' : String(Math.round(n * 1e6) / 1e6));
  return [t.instrumentId, t.type, t.date, r(t.quantity), r(t.price), r(t.amount)].join('|');
}

// ------------------------------------------------------------------ varlıklar
const ID_PREFIX: Record<AssetClass, string> = {
  bist_equity: 'BIST', tefas_fund: 'TEFAS', us_etf: 'US', us_equity: 'US', gold: 'XAU', commodity: 'CMDTY',
  cash: 'CASH', deposit: 'DEP', sukuk: 'SUKUK', bond: 'BOND',
};

export function instrumentId(assetClass: AssetClass, symbol: string): string {
  return `${ID_PREFIX[assetClass]}:${symbol.toUpperCase()}`;
}

export interface InstrumentGuess {
  assetClass: AssetClass;
  currency: Currency;
  confident: boolean;
  reason: string;
}

const GOLD = /^(GRAM|ALTIN|GA|XAU|GLDGR|GRAMALTIN)$/;

/**
 * Sembolden varlık sınıfı tahmini. Emin olunamayan durumda kullanıcıya sorulur.
 * TEFAS fon kodları 3 harf, BIST hisse kodları genellikle 4-5 harftir; ama istisnalar olduğundan
 * kesin değildir.
 */
export function guessInstrument(symbol: string, currencyHint?: Currency): InstrumentGuess {
  const s = symbol.toUpperCase().trim().replace(/\.IS$/, '');
  if (GOLD.test(s)) return { assetClass: 'gold', currency: 'TRY', confident: true, reason: 'Altın kodu' };
  if (currencyHint === 'USD') return { assetClass: 'us_equity', currency: 'USD', confident: false, reason: 'USD işlem: ABD hissesi/ETF varsayıldı' };
  if (/^[A-Z]{3}$/.test(s)) return { assetClass: 'tefas_fund', currency: 'TRY', confident: false, reason: '3 harfli kod: TEFAS fonu varsayıldı' };
  if (/^[A-Z][A-Z0-9]{3,5}$/.test(s)) return { assetClass: 'bist_equity', currency: 'TRY', confident: false, reason: '4-6 karakterli kod: BIST hissesi varsayıldı' };
  return { assetClass: 'bist_equity', currency: currencyHint ?? 'TRY', confident: false, reason: 'Tanınmayan kod' };
}

/** Varlığı portföyde bulur ya da ekler. Aynı sembol farklı sınıfta varsa ayrı varlıktır. */
export function ensureInstrument(p: Portfolio, inst: Omit<Instrument, 'id'> & { id?: string }): { portfolio: Portfolio; instrument: Instrument } {
  const id = inst.id ?? instrumentId(inst.assetClass, inst.symbol);
  const found = p.instruments.find((i) => i.id === id);
  if (found) return { portfolio: p, instrument: found };
  const instrument: Instrument = { ...inst, id, symbol: inst.symbol.toUpperCase() };
  return { portfolio: { ...p, instruments: [...p.instruments, instrument] }, instrument };
}

export function emptyPortfolio(name = 'Portföyüm'): Portfolio {
  return { id: 'main', name, instruments: [], transactions: [], cash: [], liabilities: [] };
}
