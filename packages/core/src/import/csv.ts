/**
 * CSV içe aktarma.
 *
 * Akış:  parseCsv  →  autoMap (başlıklardan sütun eşleme)  →  previewImport (satır satır
 *        doğrulama, varlık tahmini, mükerrer tespiti)  →  commitImport (kurları doldurur,
 *        varlıkları ekler, hepsini tek seferde uygular; bir satır hatalıysa hiçbiri eklenmez).
 *
 * Aracı kurumların dışa aktarım biçimleri farklıdır; tek bir biçim varsayılmaz. Sayı biçimi
 * (1.234,56 / 1,234.56) ve tarih sırası (gün/ay / ay/gün) dosya bazında tespit edilir.
 * TODO(içe aktarma): Belirli aracı kurumların örnek dosyalarıyla hazır eşleme ön ayarları.
 */
import type { AssetClass, Currency, ISODate, Portfolio, Transaction, TransactionType } from '../types';
import type { FxProvider } from '../adapters';
import {
  addTransactions, draftToTransaction, ensureInstrument, fillFx, guessInstrument, instrumentId, LedgerError,
  transactionKey, TRADE_TYPES, validateDraft, type InstrumentGuess, type TransactionDraft,
} from '../ledger';

// ------------------------------------------------------------------ CSV ayrıştırma
export interface ParsedCsv {
  headers: string[];
  rows: string[][];
  delimiter: string;
}

function detectDelimiter(firstLine: string): string {
  const counts: Record<string, number> = { ';': 0, ',': 0, '\t': 0, '|': 0 };
  let inQ = false;
  for (const ch of firstLine) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch in counts) counts[ch]!++;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]![1] > 0
    ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0]![0] : ',';
}

/** RFC 4180 uyumlu: tırnaklı alan, "" kaçışı, alan içinde satır sonu, BOM, CRLF. */
export function parseCsv(text: string, delimiter?: string): ParsedCsv {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
  const delim = delimiter ?? detectDelimiter(firstLine);
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQ = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (inQ) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c.trim() !== '')) out.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) out.push(row);
  const [headers = [], ...rows] = out;
  return { headers: headers.map((h) => h.trim()), rows: rows.map((r) => r.map((c) => c.trim())), delimiter: delim };
}

// ------------------------------------------------------------------ eşleme
export type ImportField = 'date' | 'type' | 'symbol' | 'quantity' | 'price' | 'amount' | 'commission' | 'currency' | 'name' | 'assetClass';
export type ColumnMapping = Partial<Record<ImportField, number>>;

export const FIELD_LABEL: Record<ImportField, string> = {
  date: 'Tarih', type: 'İşlem türü', symbol: 'Sembol / kod', quantity: 'Adet', price: 'Fiyat', amount: 'Tutar',
  commission: 'Komisyon', currency: 'Para birimi', name: 'Varlık adı', assetClass: 'Varlık sınıfı',
};

/** Türkçe karakterleri sadeleştirir: "İşlem Tarihi" -> "islem tarihi" */
export function normalizeText(s: string): string {
  const map: Record<string, string> = { 'İ': 'i', 'I': 'i', 'ı': 'i', 'Ş': 's', 'ş': 's', 'Ğ': 'g', 'ğ': 'g', 'Ü': 'u', 'ü': 'u', 'Ö': 'o', 'ö': 'o', 'Ç': 'c', 'ç': 'c', 'Â': 'a', 'â': 'a' };
  return s.replace(/[İIıŞşĞğÜüÖöÇçÂâ]/g, (c) => map[c]!).toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
}

const ALIASES: Record<ImportField, string[]> = {
  date: ['tarih', 'islem tarihi', 'emir tarihi', 'valor', 'valor tarihi', 'date', 'trade date', 'transaction date', 'settlement date'],
  type: ['islem', 'islem tipi', 'islem turu', 'hareket', 'hareket tipi', 'alis satis', 'yon', 'type', 'action', 'side', 'transaction type', 'activity'],
  symbol: ['sembol', 'kod', 'menkul kodu', 'hisse kodu', 'fon kodu', 'menkul', 'hisse', 'varlik kodu', 'enstruman', 'symbol', 'ticker', 'instrument', 'security'],
  quantity: ['adet', 'miktar', 'lot', 'nominal', 'pay adedi', 'quantity', 'qty', 'shares', 'units'],
  price: ['fiyat', 'birim fiyat', 'islem fiyati', 'gerceklesen fiyat', 'ortalama fiyat', 'price', 'unit price', 'trade price'],
  amount: ['tutar', 'toplam', 'toplam tutar', 'net tutar', 'islem tutari', 'brut tutar', 'amount', 'total', 'net amount', 'value'],
  commission: ['komisyon', 'masraf', 'komisyon tutari', 'ucret', 'commission', 'fee', 'fees'],
  currency: ['doviz', 'para birimi', 'doviz cinsi', 'currency', 'ccy'],
  name: ['aciklama', 'menkul adi', 'varlik adi', 'sirket', 'unvan', 'name', 'description', 'security name'],
  assetClass: ['varlik sinifi', 'urun', 'urun tipi', 'piyasa', 'asset class', 'asset type'],
};

/**
 * Başlıklardan sütun eşlemesi. Her (başlık, alan) çifti puanlanır: tam eşleşme > kelime olarak
 * içerme; kısmi eşleşmede daha uzun ifade daha yüksek puan alır. Atama en yüksek puandan başlar,
 * her sütun ve alan bir kez kullanılır. ("İşlem Tutarı" -> tutar, "İşlem Tarihi" -> tarih)
 */
export function autoMap(headers: string[]): ColumnMapping {
  const norm = headers.map(normalizeText);
  const scored: { field: ImportField; col: number; score: number }[] = [];
  norm.forEach((h, col) => {
    for (const field of Object.keys(ALIASES) as ImportField[]) {
      let best = 0;
      for (const a of ALIASES[field]) {
        if (h === a) best = Math.max(best, 1000 + a.length);
        else if (` ${h} `.includes(` ${a} `)) best = Math.max(best, a.length);
      }
      if (best) scored.push({ field, col, score: best });
    }
  });
  scored.sort((a, b) => b.score - a.score || a.col - b.col);
  const m: ColumnMapping = {};
  const usedCols = new Set<number>();
  for (const s of scored) {
    if (m[s.field] !== undefined || usedCols.has(s.col)) continue;
    m[s.field] = s.col;
    usedCols.add(s.col);
  }
  return m;
}

export function missingRequired(m: ColumnMapping): ImportField[] {
  const req: ImportField[] = ['date', 'symbol'];
  const out = req.filter((f) => m[f] === undefined);
  if (m.quantity === undefined && m.amount === undefined) out.push('quantity');
  return out;
}

// ------------------------------------------------------------------ değer çözümleme
export type NumberLocale = 'tr' | 'en';
export type DateOrder = 'dmy' | 'mdy';

/** Sütundaki örneklerden ondalık ayırıcıyı tahmin eder. */
export function detectNumberLocale(samples: string[], fallback: NumberLocale = 'tr'): NumberLocale {
  let tr = 0, en = 0;
  for (const raw of samples) {
    const s = raw.replace(/[^\d.,]/g, '');
    const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
    if (last < 0) continue;
    const sep = s[last];
    const digitsAfter = s.length - last - 1;
    const both = s.includes('.') && s.includes(',');
    if (both || digitsAfter !== 3) { if (sep === ',') tr++; else en++; }  // 3 hane belirsizdir
  }
  return tr === en ? fallback : tr > en ? 'tr' : 'en';
}

export function parseNumber(raw: string, locale: NumberLocale): number | null {
  let s = raw.trim().replace(/[₺$€\s]|TL|TRY|USD|EUR/gi, '');
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.endsWith('-')) { neg = true; s = s.slice(0, -1); }
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); } else if (s.startsWith('+')) s = s.slice(1);
  s = locale === 'tr' ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return neg ? -n : n;
}

const DATE_RE = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})/;

export function detectDateOrder(samples: string[]): DateOrder {
  for (const s of samples) {
    const m = s.match(DATE_RE);
    if (!m || m[1]!.length === 4) continue;
    if (Number(m[1]) > 12) return 'dmy';
    if (Number(m[2]) > 12) return 'mdy';
  }
  return 'dmy';  // Türkiye varsayılanı
}

export function parseDate(raw: string, order: DateOrder): ISODate | null {
  const m = raw.trim().match(DATE_RE);
  if (!m) return null;
  let [y, mo, d] = [0, 0, 0];
  if (m[1]!.length === 4) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if (order === 'dmy') [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else [mo, d, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 100) y += 2000;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : null;
}

const TYPE_WORDS: [RegExp, TransactionType][] = [
  [/^(alis|al|alim|buy|bought|b|purchase)$|alis|alim/, 'buy'],
  [/^(satis|sat|sell|sold|s)$|satis/, 'sell'],
  [/temettu|kar payi|kar pay|dividend|div/, 'dividend'],
  [/kupon|kira|coupon/, 'coupon'],
  [/stopaj|vergi|withholding|tax/, 'tax_withheld'],
  [/saklama|custody/, 'custody_fee'],
  [/komisyon|masraf|ucret|fee|commission/, 'fee'],
  [/faiz|interest/, 'interest'],
  [/para yatirma|yatirma|deposit|virman giris/, 'deposit'],
  [/para cekme|cekme|withdraw|virman cikis/, 'withdrawal'],
];

export function parseType(raw: string): TransactionType | null {
  const s = normalizeText(raw);
  if (!s) return null;
  for (const [re, t] of TYPE_WORDS) if (re.test(s)) return t;
  return null;
}

export function parseCurrency(raw: string | undefined, fallback: Currency): Currency | null {
  if (!raw || !raw.trim()) return fallback;
  const s = normalizeText(raw);
  if (['tl', 'try', 'turk lirasi', '₺'].includes(s) || raw.trim() === '₺') return 'TRY';
  if (['usd', 'dolar', 'abd dolari', '$'].includes(s) || raw.trim() === '$') return 'USD';
  if (['eur', 'euro', 'avro'].includes(s) || raw.trim() === '€') return 'EUR';
  return null;
}

const CLASS_WORDS: [RegExp, AssetClass][] = [
  [/fon|tefas|fund/, 'tefas_fund'], [/etf/, 'us_etf'], [/altin|gold/, 'gold'], [/kira sertifikasi|sukuk/, 'sukuk'],
  [/tahvil|bono|bond/, 'bond'], [/abd|yurt disi|us |nasdaq|nyse/, 'us_equity'], [/hisse|pay|bist|equity|stock/, 'bist_equity'],
];

function parseAssetClass(raw: string | undefined): AssetClass | null {
  if (!raw) return null;
  const s = ` ${normalizeText(raw)} `;
  for (const [re, c] of CLASS_WORDS) if (re.test(s)) return c;
  return null;
}

// ------------------------------------------------------------------ önizleme
export interface ImportOptions {
  today: ISODate;
  defaultCurrency?: Currency;
  numberLocale?: NumberLocale;
  dateOrder?: DateOrder;
  /** Kullanıcının bir sembol için seçtiği varlık sınıfı (tahmini geçersiz kılar) */
  assetClassOverrides?: Record<string, AssetClass>;
  /** Sembol dizini: bilinen kodun adı, sınıfı ve para birimi (tahminden önce gelir) */
  lookup?: (symbol: string) => { name: string; assetClass: AssetClass; currency: Currency } | null;
}

export interface ImportRow {
  line: number;                 // dosyadaki satır no (başlık = 1)
  raw: string[];
  symbol?: string;
  draft?: TransactionDraft;     // kur alanları henüz boş olabilir
  guess?: InstrumentGuess;
  name?: string;
  errors: string[];
  warnings: string[];
  duplicate: boolean;
}

export interface ImportPreview {
  rows: ImportRow[];
  numberLocale: NumberLocale;
  dateOrder: DateOrder;
  mapping: ColumnMapping;
  /** valid = içe aktarılacak satır sayısı (hatasız ve mükerrer değil) */
  stats: { total: number; valid: number; invalid: number; duplicates: number; newInstruments: string[]; uncertainInstruments: string[] };
}

export function previewImport(csv: ParsedCsv, mapping: ColumnMapping, portfolio: Portfolio, opts: ImportOptions): ImportPreview {
  const col = (f: ImportField) => mapping[f];
  const cell = (r: string[], f: ImportField) => { const i = col(f); return i === undefined ? undefined : r[i]; };
  const numericSamples = csv.rows.slice(0, 200).flatMap((r) =>
    (['quantity', 'price', 'amount', 'commission'] as ImportField[]).map((f) => cell(r, f) ?? '').filter(Boolean));
  const numberLocale = opts.numberLocale ?? detectNumberLocale(numericSamples, csv.delimiter === ';' ? 'tr' : 'en');
  const dateOrder = opts.dateOrder ?? detectDateOrder(csv.rows.slice(0, 200).map((r) => cell(r, 'date') ?? ''));
  const existingKeys = new Set(portfolio.transactions.map(transactionKey));
  const seenInFile = new Set<string>();
  const fallbackCcy = opts.defaultCurrency ?? 'TRY';

  const rows: ImportRow[] = csv.rows.map((raw, i) => {
    const row: ImportRow = { line: i + 2, raw, errors: [], warnings: [], duplicate: false };
    const num = (f: ImportField) => {
      const v = cell(raw, f);
      if (v === undefined || v === '') return undefined;
      const n = parseNumber(v, numberLocale);
      if (n === null) row.errors.push(`${FIELD_LABEL[f]} okunamadı: "${v}"`);
      return n ?? undefined;
    };

    const dateRaw = cell(raw, 'date') ?? '';
    const date = parseDate(dateRaw, dateOrder);
    if (!date) row.errors.push(`Tarih okunamadı: "${dateRaw}"`);

    const symbolRaw = (cell(raw, 'symbol') ?? '').toUpperCase().replace(/\.IS$/, '').trim();
    if (!symbolRaw) row.errors.push('Sembol boş.');
    row.symbol = symbolRaw;
    row.name = cell(raw, 'name') || undefined;

    let quantity = num('quantity');
    let price = num('price');
    let amount = num('amount');
    const commission = num('commission');
    const ccy = parseCurrency(cell(raw, 'currency'), fallbackCcy);
    if (!ccy) row.errors.push(`Para birimi tanınmadı: "${cell(raw, 'currency')}"`);

    const typeRaw = cell(raw, 'type');
    let type = typeRaw ? parseType(typeRaw) : null;
    if (!type && typeRaw) row.errors.push(`İşlem türü tanınmadı: "${typeRaw}"`);
    if (!type && !typeRaw && quantity !== undefined) {
      type = quantity < 0 ? 'sell' : 'buy';
      row.warnings.push('İşlem türü sütunu yok; adet işaretinden çıkarıldı.');
    }
    if (!type && !typeRaw) row.errors.push('İşlem türü belirlenemedi.');
    // Dışa aktarımlarda alış/satış tutarları çoğunlukla işaretlidir; tür ayrı geldiği için mutlak değer kullanılır.
    if (quantity !== undefined) quantity = Math.abs(quantity);
    if (amount !== undefined) amount = Math.abs(amount);
    if (type && TRADE_TYPES.includes(type) && price === undefined && amount !== undefined && quantity) {
      price = amount / quantity;
      row.warnings.push('Fiyat sütunu yok; tutar ÷ adet ile hesaplandı.');
    }

    if (symbolRaw && ccy) {
      const overridden = opts.assetClassOverrides?.[symbolRaw] ?? parseAssetClass(cell(raw, 'assetClass')) ?? undefined;
      const existing = portfolio.instruments.find((x) => x.symbol === symbolRaw && (!overridden || x.assetClass === overridden));
      if (existing) {
        row.guess = { assetClass: existing.assetClass, currency: existing.currency, confident: true, reason: 'Portföyde mevcut' };
      } else {
        const hit = overridden ? null : opts.lookup?.(symbolRaw) ?? null;
        if (hit) {
          row.guess = { assetClass: hit.assetClass, currency: hit.currency, confident: true, reason: 'Sembol listesinde' };
          row.name ??= hit.name;
        } else {
          const g = guessInstrument(symbolRaw, ccy);
          row.guess = overridden ? { assetClass: overridden, currency: ccy, confident: true, reason: 'Belirtilen sınıf' } : g;
        }
      }
    }

    if (row.errors.length === 0 && type && date && ccy && row.guess) {
      const id = instrumentId(row.guess.assetClass, symbolRaw);
      const inst = portfolio.instruments.find((x) => x.id === id);
      const draft: TransactionDraft = { type, instrumentId: id, date, currency: ccy, note: `CSV satır ${row.line}` };
      if (TRADE_TYPES.includes(type)) Object.assign(draft, { quantity, price, commission: commission ? Math.abs(commission) : undefined });
      else draft.amount = amount ?? (quantity !== undefined && price !== undefined ? quantity * price : undefined);
      const fe = validateDraft(draft, { today: opts.today, instrument: inst });
      row.errors.push(...fe.map((x) => x.message));
      if (!fe.length) {
        row.draft = draft;
        const key = transactionKey(draft);
        if (existingKeys.has(key)) { row.duplicate = true; row.warnings.push('Portföyde aynı işlem zaten var; atlanacak.'); }
        else if (seenInFile.has(key)) { row.duplicate = true; row.warnings.push('Dosyada aynı işlem iki kez var; ikincisi atlanacak.'); }
        seenInFile.add(key);
      }
    }
    return row;
  });

  // Yalnızca gerçekten eklenecek satırların yeni varlıkları sorulur
  const usable = rows.filter((r) => r.draft && !r.duplicate);
  const valid = usable.length;
  const isNew = (r: ImportRow) => !portfolio.instruments.some((x) => x.id === r.draft!.instrumentId);
  const newInstruments = new Set(usable.filter(isNew).map((r) => r.symbol!));
  const uncertain = new Set(usable.filter((r) => isNew(r) && !r.guess!.confident).map((r) => r.symbol!));
  return {
    rows, numberLocale, dateOrder, mapping,
    stats: {
      total: rows.length, valid, invalid: rows.filter((r) => r.errors.length).length,
      duplicates: rows.filter((r) => r.duplicate).length,
      newInstruments: [...newInstruments].sort(), uncertainInstruments: [...uncertain].sort(),
    },
  };
}

// ------------------------------------------------------------------ uygulama
export interface CommitResult {
  portfolio: Portfolio;
  added: number;
  skippedDuplicates: number;
  skippedInvalid: number;
}

export class ImportError extends Error {
  constructor(message: string, public line?: number) { super(message); }
}

/**
 * Geçerli satırları uygular. Atomiktir: herhangi bir satır uygulanamazsa (ör. eldekinden fazla
 * satış) hiçbir değişiklik yapılmaz ve hatalı satır numarası bildirilir.
 */
export async function commitImport(portfolio: Portfolio, preview: ImportPreview, fx: Pick<FxProvider, 'getRateOn'>): Promise<CommitResult> {
  const usable = preview.rows.filter((r) => r.draft && !r.duplicate);
  let p = portfolio;
  for (const r of usable) {
    const g = r.guess!;
    p = ensureInstrument(p, { id: r.draft!.instrumentId, symbol: r.symbol!, name: r.name ?? r.symbol!, assetClass: g.assetClass, currency: g.currency }).portfolio;
  }
  // Aynı gün için kuru bir kez sor
  const cache = new Map<string, number>();
  const cachedFx = {
    getRateOn: async (base: 'USD' | 'EUR', date: ISODate) => {
      const k = `${base}|${date}`;
      if (!cache.has(k)) cache.set(k, await fx.getRateOn(base, date));
      return cache.get(k)!;
    },
  };
  const txs: Transaction[] = [];
  const lineOf = new Map<string, number>();
  for (const r of usable) {
    let filled: TransactionDraft;
    try { filled = await fillFx(r.draft!, cachedFx); }
    catch { throw new ImportError(`${r.draft!.date} için kur bulunamadı.`, r.line); }
    const t = draftToTransaction(filled);
    lineOf.set(t.id, r.line);
    txs.push(t);
  }
  try {
    p = addTransactions(p, txs);
  } catch (e) {
    if (e instanceof LedgerError) {
      const line = e.transactionId ? lineOf.get(e.transactionId) : undefined;
      throw new ImportError(line ? `Satır ${line}: ${e.message}` : e.message, line);
    }
    throw e;
  }
  return {
    portfolio: p, added: txs.length,
    skippedDuplicates: preview.rows.filter((r) => r.duplicate).length,
    skippedInvalid: preview.rows.filter((r) => !r.draft).length,
  };
}

/** İşlemleri CSV'ye aktarır (yedek / başka uygulamaya taşıma). Türkçe biçim, ; ayırıcı. */
export function exportCsv(p: Portfolio): string {
  const sym = new Map(p.instruments.map((i) => [i.id, i]));
  const n = (v?: number) => (v === undefined ? '' : String(v).replace('.', ','));
  const q = (s: string) => (/[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const head = 'Tarih;İşlem türü;Sembol;Varlık sınıfı;Adet;Fiyat;Tutar;Komisyon;Para birimi;Kur;USD/TRY;Not';
  const typeTr: Record<TransactionType, string> = { buy: 'Alış', sell: 'Satış', dividend: 'Temettü', coupon: 'Kupon', interest: 'Faiz',
    tax_withheld: 'Stopaj', fee: 'Masraf', custody_fee: 'Saklama', deposit: 'Para yatırma', withdrawal: 'Para çekme' };
  const lines = [...p.transactions].sort((a, b) => a.date.localeCompare(b.date)).map((t) => {
    const i = sym.get(t.instrumentId);
    const [y, m, d] = t.date.split('-');
    return [`${d}.${m}.${y}`, typeTr[t.type], i?.symbol ?? t.instrumentId, i?.assetClass ?? '', n(t.quantity), n(t.price), n(t.amount),
      n(t.commission), t.currency, n(t.fxToTRY), n(t.usdTRY), q(t.note ?? '')].join(';');
  });
  return `\uFEFF${[head, ...lines].join('\n')}\n`;
}
