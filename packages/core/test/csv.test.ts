import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  autoMap, commitImport, detectDateOrder, detectNumberLocale, emptyPortfolio, exportCsv, ImportError, missingRequired,
  parseCsv, parseDate, parseNumber, parseType, previewImport, summarizePortfolio,
} from '../src';

const read = (f: string) => readFileSync(new URL(`../fixtures/csv/${f}`, import.meta.url), 'utf8');
const TODAY = '2026-12-20';
const fx = { getRateOn: async (base: 'USD' | 'EUR', date: string) => (base === 'USD' ? (date < '2025-06-01' ? 36 : 40) : 42) };

describe('CSV ayrıştırma', () => {
  it('tırnak, kaçış, alan içi satır sonu, BOM, CRLF', () => {
    const r = parseCsv('\uFEFFa;b\r\n"x;1";"say ""merhaba"""\r\n"çok\nsatır";2\r\n\r\n');
    expect(r.delimiter).toBe(';');
    expect(r.headers).toEqual(['a', 'b']);
    expect(r.rows).toEqual([['x;1', 'say "merhaba"'], ['çok\nsatır', '2']]);
  });
  it('sayı biçimi ve tarih sırası tespiti', () => {
    expect(detectNumberLocale(['1.234,56', '12,5', '100'])).toBe('tr');
    expect(detectNumberLocale(['1,234.56', '12.5'])).toBe('en');
    expect(detectNumberLocale(['1.000'], 'tr')).toBe('tr');      // 3 hane belirsiz -> varsayılan
    expect(detectDateOrder(['03/14/2025'])).toBe('mdy');
    expect(detectDateOrder(['14.03.2025'])).toBe('dmy');
  });
  it('değer çözümleme', () => {
    expect(parseNumber('28.550,00', 'tr')).toBe(28550);
    expect(parseNumber('-$4,802.50', 'en')).toBe(-4802.5);
    expect(parseNumber('(1.43)', 'en')).toBe(-1.43);
    expect(parseNumber('12,5 TL', 'tr')).toBe(12.5);
    expect(parseNumber('abc', 'tr')).toBeNull();
    expect(parseDate('31.02.2025', 'dmy')).toBeNull();
    expect(parseDate('2025-03-14', 'mdy')).toBe('2025-03-14');
    expect(parseDate('5.7.25', 'dmy')).toBe('2025-07-05');
    expect(parseType('ALIŞ')).toBe('buy');
    expect(parseType('Kâr Payı')).toBe('dividend');
    expect(parseType('WITHHOLDING TAX')).toBe('tax_withheld');
    expect(parseType('Transfer')).toBeNull();
  });
});

describe('sütun eşleme', () => {
  it('Türkçe başlıklar; "İşlem Tutarı" türe değil tutara eşlenir', () => {
    const m = autoMap(parseCsv(read('tr-ornek.csv')).headers);
    expect(m).toEqual({ date: 0, type: 1, symbol: 2, name: 3, quantity: 4, price: 5, amount: 6, commission: 7, currency: 8 });
    expect(missingRequired(m)).toEqual([]);
  });
  it('İngilizce başlıklar', () => {
    const m = autoMap(parseCsv(read('en-ornek.csv')).headers);
    expect(m).toMatchObject({ date: 0, type: 1, symbol: 2, name: 3, quantity: 4, price: 5, amount: 6, commission: 7, currency: 8 });
  });
  it('eksik zorunlu alanlar', () => {
    expect(missingRequired(autoMap(['Adet', 'Fiyat']))).toEqual(['date', 'symbol']);
  });
});

describe('Türkçe dosya', () => {
  const csv = parseCsv(read('tr-ornek.csv'));
  const pv = previewImport(csv, autoMap(csv.headers), emptyPortfolio(), { today: TODAY });

  it('satır bazında doğrulama, mükerrer ve hatalar', () => {
    expect(pv.numberLocale).toBe('tr');
    expect(pv.stats).toMatchObject({ total: 10, valid: 7, invalid: 2, duplicates: 1 });
    const byLine = new Map(pv.rows.map((r) => [r.line, r]));
    expect(byLine.get(9)!.duplicate).toBe(true);                       // aynı altın alışı
    expect(byLine.get(10)!.errors[0]).toMatch(/Tarih okunamadı/);      // 31.02
    expect(byLine.get(11)!.errors[0]).toMatch(/İşlem türü tanınmadı/); // Transfer
    expect(byLine.get(4)!.draft).toMatchObject({ quantity: 1000, price: 2.345678, instrumentId: 'TEFAS:TTE' });
    expect(byLine.get(8)!.draft!.instrumentId).toBe('XAU:GRAM');
    expect(pv.stats.uncertainInstruments).toEqual(['ASELS', 'THYAO', 'TTE']);
  });

  it('uygular, kur doldurur, pozisyonlar doğru', async () => {
    const res = await commitImport(emptyPortfolio(), pv, fx);
    expect(res).toMatchObject({ added: 7, skippedDuplicates: 1, skippedInvalid: 2 });
    const thy = res.portfolio.transactions.filter((t) => t.instrumentId === 'BIST:THYAO');
    expect(thy.every((t) => t.usdTRY === 36 && t.fxToTRY === 1)).toBe(true);
    expect(res.portfolio.instruments.find((i) => i.symbol === 'TTE')!.name).toBe('İş Portföy, Teknoloji Fonu');
    const s = summarizePortfolio(res.portfolio, [{ instrumentId: 'BIST:THYAO', price: 300, currency: 'TRY', asOf: '2026-12-19T15:00:00Z', source: 't' }],
      { asOf: '2026-12-19T15:00:00Z', toTRY: { TRY: 1, USD: 51, EUR: 55 }, source: 't' }, { view: 'TRY', today: TODAY, nowISO: '2026-12-19T16:00:00Z' });
    expect(s.holdings.find((h) => h.instrument.symbol === 'THYAO')!.quantity).toBe(60);
  });

  it('aynı dosyayı ikinci kez aktarınca hepsi mükerrer', async () => {
    const first = await commitImport(emptyPortfolio(), pv, fx);
    const again = previewImport(csv, autoMap(csv.headers), first.portfolio, { today: TODAY });
    expect(again.stats.valid).toBe(0);
    expect(again.stats.duplicates).toBe(8);
  });

  it('dışa aktarılan dosya geri okunabilir', async () => {
    const first = await commitImport(emptyPortfolio(), pv, fx);
    const out = parseCsv(exportCsv(first.portfolio));
    const back = previewImport(out, autoMap(out.headers), emptyPortfolio(), { today: TODAY });
    expect(back.stats).toMatchObject({ valid: 7, invalid: 0 });
    const res = await commitImport(emptyPortfolio(), back, fx);
    expect(res.portfolio.instruments.map((i) => i.id).sort()).toEqual(first.portfolio.instruments.map((i) => i.id).sort());
  });
});

describe('yabancı aracı kurum biçimi', () => {
  const csv = parseCsv(read('en-ornek.csv'));
  const pv = previewImport(csv, autoMap(csv.headers), emptyPortfolio(), { today: TODAY, assetClassOverrides: { QQQ: 'us_etf', TQQQ: 'us_etf' } });
  it('ay/gün, işaretli tutarlar, parantezli negatif', () => {
    expect(pv).toMatchObject({ numberLocale: 'en', dateOrder: 'mdy' });
    expect(pv.stats).toMatchObject({ valid: 5, invalid: 0 });
    expect(pv.rows[0]!.draft).toMatchObject({ date: '2025-03-14', quantity: 10, price: 480.25, commission: 1, currency: 'USD', instrumentId: 'US:QQQ' });
    expect(pv.rows[3]!.draft).toMatchObject({ type: 'tax_withheld', amount: 1.43 });
    expect(pv.rows[4]!.draft).toMatchObject({ type: 'sell', quantity: 2 });
  });
  it('USD işlemlerde kur işlem gününden', async () => {
    const res = await commitImport(emptyPortfolio(), pv, fx);
    const sell = res.portfolio.transactions.find((t) => t.type === 'sell')!;
    expect(sell).toMatchObject({ fxToTRY: 40, usdTRY: 40 });
  });
});

describe('atomiklik', () => {
  it('eldekinden fazla satış olursa hiçbir satır eklenmez ve satır no bildirilir', async () => {
    const csv = parseCsv('Tarih;İşlem;Sembol;Adet;Fiyat\n01.02.2025;Alış;SISE;10;40\n01.03.2025;Satış;SISE;15;45\n');
    const pv = previewImport(csv, autoMap(csv.headers), emptyPortfolio(), { today: TODAY });
    expect(pv.stats.valid).toBe(2);
    const err = await commitImport(emptyPortfolio(), pv, fx).catch((e) => e);
    expect(err).toBeInstanceOf(ImportError);
    expect(err.line).toBe(3);
    expect(err.message).toMatch(/Satır 3: 1 Mart 2025 tarihli SISE satışı/);
  });
});
