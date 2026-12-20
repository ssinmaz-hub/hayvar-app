/**
 * Portföy yedeği: dışa aktarma ve geri yükleme.
 *
 * Biçim: {"format":"hayvar-backup","version":1,"exportedAt":…,"portfolio":{…}} (JSON).
 * Geri yüklemede yapı ve alanlar tek tek denetlenir, sonra defter kuralları (eldekinden fazla
 * satış vb.) baştan uygulanır; hatalı yedek yüklenmez, mevcut veri değişmez.
 * Yedek tutar içerir: kullanıcıya güvenli yerde saklaması söylenir.
 */
import { ASSET_CLASS_LABEL, type AssetClass, type Currency, type Instrument, type Portfolio, type Transaction, type TransactionType } from '../types';
import { addTransactions, LedgerError } from '../ledger';
import { formatTRDate } from '../format';

export const BACKUP_FORMAT = 'hayvar-backup';
export const BACKUP_VERSION = 1;

export class BackupError extends Error {}

export interface BackupInfo {
  exportedAt: string | null;
  instruments: number;
  transactions: number;
  firstDate: string | null;
  lastDate: string | null;
}

export function createBackup(p: Portfolio, nowISO = new Date().toISOString()): string {
  return JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: nowISO, portfolio: p }, null, 1);
}

export function backupFileName(nowISO = new Date().toISOString()): string {
  return `hayvar-yedek-${nowISO.slice(0, 10)}.json`;
}

const CLASSES = Object.keys(ASSET_CLASS_LABEL) as AssetClass[];
const CCY: Currency[] = ['TRY', 'USD', 'EUR'];
const TYPES: TransactionType[] = ['buy', 'sell', 'dividend', 'coupon', 'interest', 'tax_withheld', 'fee', 'custody_fee', 'deposit', 'withdrawal'];
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown) => typeof v === 'string' && v.length > 0;
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

function fail(msg: string): never { throw new BackupError(msg); }

/** Yedek metnini doğrular ve portföyü döndürür. Hata mesajları Türkçe ve kullanıcıya gösterilebilir. */
export function parseBackup(text: string): { portfolio: Portfolio; info: BackupInfo } {
  let raw: any;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { fail('Dosya okunamadı: geçerli bir yedek (JSON) değil.'); }
  if (!raw || raw.format !== BACKUP_FORMAT) fail('Bu bir Hayvar yedeği değil.');
  if (raw.version !== BACKUP_VERSION) fail(`Yedek sürümü desteklenmiyor (${String(raw.version)}).`);
  const p = raw.portfolio;
  if (!p || !Array.isArray(p.instruments) || !Array.isArray(p.transactions)) fail('Yedekte portföy bilgisi eksik.');

  const instruments: Instrument[] = p.instruments.map((i: any, k: number) => {
    if (!isStr(i?.id) || !isStr(i?.symbol) || !CLASSES.includes(i?.assetClass) || !CCY.includes(i?.currency)) {
      fail(`Varlık ${k + 1} hatalı (kod, sınıf veya para birimi).`);
    }
    return { ...i, name: typeof i.name === 'string' && i.name ? i.name : i.symbol };
  });
  const ids = new Set(instruments.map((i) => i.id));
  if (ids.size !== instruments.length) fail('Yedekte aynı varlık iki kez var.');

  const txs: Transaction[] = p.transactions.map((t: any, k: number) => {
    const where = `İşlem ${k + 1}`;
    if (!isStr(t?.id) || !TYPES.includes(t?.type) || !isDate(t?.date) || !CCY.includes(t?.currency)) fail(`${where}: tür, tarih veya para birimi hatalı.`);
    if (!isNum(t.fxToTRY) || t.fxToTRY <= 0 || !isNum(t.usdTRY) || t.usdTRY <= 0) fail(`${where}: kur bilgisi hatalı.`);
    if (t.type === 'buy' || t.type === 'sell') {
      if (!isNum(t.quantity) || t.quantity <= 0 || !isNum(t.price) || t.price < 0) fail(`${where}: adet veya fiyat hatalı.`);
    } else if (!isNum(t.amount)) fail(`${where}: tutar hatalı.`);
    if (t.commission !== undefined && (!isNum(t.commission) || t.commission < 0)) fail(`${where}: komisyon hatalı.`);
    return t as Transaction;
  });

  const base: Portfolio = {
    id: isStr(p.id) ? p.id : 'main', name: isStr(p.name) ? p.name : 'Portföyüm', instruments, transactions: [],
    cash: Array.isArray(p.cash) ? p.cash : [], liabilities: Array.isArray(p.liabilities) ? p.liabilities : [],
    ...(p.targets && typeof p.targets === 'object' ? { targets: p.targets } : {}),
  };
  let portfolio: Portfolio;
  try { portfolio = addTransactions(base, txs); } catch (e) {
    if (e instanceof LedgerError) fail(`Yedek tutarsız: ${e.message}`);
    throw e;
  }
  return { portfolio, info: backupInfo(portfolio, typeof raw.exportedAt === 'string' ? raw.exportedAt : null) };
}

export function backupInfo(p: Portfolio, exportedAt: string | null = null): BackupInfo {
  const dates = p.transactions.map((t) => t.date).sort();
  return { exportedAt, instruments: p.instruments.length, transactions: p.transactions.length,
    firstDate: dates[0] ?? null, lastDate: dates[dates.length - 1] ?? null };
}

export function backupInfoText(i: BackupInfo): string {
  const range = i.firstDate ? ` · ${formatTRDate(i.firstDate)} – ${formatTRDate(i.lastDate!)}` : '';
  return `${i.transactions} işlem, ${i.instruments} varlık${range}`;
}
