import { describe, expect, it } from 'vitest';
import portfolioJson from '../fixtures/portfolio.json';
import instrumentsJson from '../fixtures/instruments.json';
import {
  addMonths, backupInfoText, BackupError, createBackup, createDirectory, entryInstrument, lastTradeQuotes, monthGrid,
  parseBackup, parseCsv, previewImport, summarizePortfolio, type DirectoryData, type Portfolio,
} from '../src';

const sample = portfolioJson as unknown as Portfolio;

describe('yedek', () => {
  it('yedeklenen portföy aynen geri yüklenir', () => {
    const text = createBackup(sample, '2026-12-20T10:00:00Z');
    const { portfolio, info } = parseBackup(text);
    expect(portfolio.transactions).toEqual(sample.transactions);
    expect(portfolio.instruments).toEqual(sample.instruments);
    expect(info.exportedAt).toBe('2026-12-20T10:00:00Z');
    expect(backupInfoText(info)).toMatch(/^\d+ işlem, \d+ varlık · /);
  });
  it('bozuk veya tutarsız yedeği reddeder', () => {
    expect(() => parseBackup('merhaba')).toThrow(BackupError);
    expect(() => parseBackup('{"format":"baska"}')).toThrow('Hayvar yedeği değil');
    const bad = JSON.parse(createBackup(sample));
    bad.portfolio.transactions[0].fxToTRY = 0;
    expect(() => parseBackup(JSON.stringify(bad))).toThrow('İşlem 1: kur bilgisi hatalı.');
    // eldekinden fazla satış: defter kuralı geri yüklemede de uygulanır
    const over = JSON.parse(createBackup(sample));
    const buy = over.portfolio.transactions.find((t: any) => t.type === 'buy');
    over.portfolio.transactions.push({ ...buy, id: 'x-sell', type: 'sell', quantity: buy.quantity * 1000, date: '2026-12-01' });
    expect(() => parseBackup(JSON.stringify(over))).toThrow(/Yedek tutarsız/);
  });
});

describe('son işlem fiyatı', () => {
  it('fiyatı olmayan varlık için son alış/satış fiyatı, uyarıyla', () => {
    const p: Portfolio = { id: 'm', name: 'p', cash: [], liabilities: [],
      instruments: [{ id: 'US:UPRO', symbol: 'UPRO', name: 'ProShares UltraPro S&P 500', assetClass: 'us_etf', currency: 'USD' }],
      transactions: [
        { id: '1', instrumentId: 'US:UPRO', type: 'buy', date: '2026-03-01', quantity: 10, price: 80, currency: 'USD', fxToTRY: 38, usdTRY: 38 },
        { id: '2', instrumentId: 'US:UPRO', type: 'buy', date: '2026-06-01', quantity: 5, price: 95, currency: 'USD', fxToTRY: 40, usdTRY: 40 },
      ] };
    const q = lastTradeQuotes(p, []);
    expect(q).toEqual([expect.objectContaining({ instrumentId: 'US:UPRO', price: 95, kind: 'last_trade' })]);
    expect(lastTradeQuotes(p, ['US:UPRO'])).toEqual([]);
    const fx = { asOf: '2026-12-20T15:00:00Z', toTRY: { TRY: 1, USD: 42, EUR: 45 }, source: 't' };
    const s = summarizePortfolio(p, q, fx, { view: 'TRY', today: '2026-12-20', nowISO: '2026-12-20T15:00:00Z' } as any);
    expect(s.holdings[0]!.priceIsLastTrade).toBe(true);
    expect(s.holdings[0]!.marketValue).toBeCloseTo(15 * 95 * 42);
    expect(s.warnings).toContain('UPRO: güncel fiyat yok; son işlem fiyatı (1 Haziran 2026) kullanıldı');
  });
});

describe('takvim', () => {
  it('Pazartesi başlayan 42 hücre; sınırlar', () => {
    const g = monthGrid(2026, 11, { max: '2026-12-20' });          // Aralık 2026: 1'i Salı
    expect(g).toHaveLength(42);
    expect(g[0]!.iso).toBe('2026-11-30');
    expect(g[1]).toMatchObject({ iso: '2026-12-01', day: 1, inMonth: true });
    expect(g.find((c) => c.iso === '2026-12-21')!.disabled).toBe(true);
    expect(g.find((c) => c.iso === '2026-12-20')!.disabled).toBe(false);
    expect(addMonths(2026, 11, 1)).toEqual({ y: 2027, m: 0 });
    expect(addMonths(2026, 0, -1)).toEqual({ y: 2025, m: 11 });
  });
});

describe('CSV ve sembol dizini', () => {
  it('kodu dizinde olan satır adı ve sınıfı dizinden alır', () => {
    const dir = createDirectory(instrumentsJson as unknown as DirectoryData);
    const csv = parseCsv('Tarih;İşlem;Sembol;Adet;Fiyat;Para birimi\n01.03.2026;Alış;UPRO;10;80;USD\n');
    const pv = previewImport(csv, { date: 0, type: 1, symbol: 2, quantity: 3, price: 4, currency: 5 },
      { id: 'm', name: 'p', instruments: [], transactions: [], cash: [], liabilities: [] },
      { today: '2026-12-20', lookup: (s) => { const h = dir.bySymbol(s); return h.length === 1 ? entryInstrument(h[0]!) : null; } });
    expect(pv.rows[0]!.guess).toMatchObject({ assetClass: 'us_etf', confident: true });
    expect(pv.rows[0]!.name).toBe('ProShares UltraPro S&P 500');
  });
});
