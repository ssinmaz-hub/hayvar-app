import { describe, expect, it } from 'vitest';
import instrumentsJson from '../fixtures/instruments.json';
import { createDirectory, entryInstrument, fold, type DirectoryData } from '../src';

const dir = createDirectory(instrumentsJson as unknown as DirectoryData);
const syms = (q: string, n = 5, mode: 'symbol' | 'name' = 'symbol') => dir.search(q, n, mode).map((e) => e.symbol);

describe('sembol dizini', () => {
  it('kod ve adı karşılıklı bulur', () => {
    expect(dir.size).toBeGreaterThan(10000);
    expect(syms('UPRO')[0]).toBe('UPRO');
    expect(dir.bySymbol('upro')[0]!.name).toBe('ProShares UltraPro S&P 500');
    expect(syms('proshares ultrapro s&p')).toContain('UPRO');
    expect(syms('ultrapro qqq')[0]).toBe('TQQQ');
    expect(syms('apple')[0]).toBe('AAPL');
    expect(syms('ultrapro', 3, 'name')).toEqual(expect.arrayContaining(['TQQQ', 'UPRO']));
    expect(syms('koç', 1, 'name')).toEqual(['KCHOL']);       // ad alanında ad eşleşmesi önce
  });
  it('Türkçe karakter ve büyük/küçük harf duyarsız', () => {
    expect(fold('TÜRK HAVA Yolları')).toBe('turk hava yollari');
    expect(syms('türk hava')[0]).toBe('THYAO');
    expect(syms('turk hava')[0]).toBe('THYAO');
    expect(syms('KOÇ HOLDİNG')[0]).toBe('KCHOL');
    expect(syms('thy', 2)).toEqual(['THY', 'THYAO']);   // THY bir ABD kodu: tam eşleşme önce, sonra BIST
    expect(dir.bySymbol('THYAO.IS')[0]!.market).toBe('BIST');
  });
  it('kodun başı kod içinde geçmesinden önce gelir; boş sorgu boş', () => {
    expect(syms('QQQ', 3)[0]).toBe('QQQ');
    expect(dir.search('')).toEqual([]);
    expect(dir.search('zzzzqqqxx')).toEqual([]);
  });
  it('varlık sınıfı ve para birimi', () => {
    expect(entryInstrument(dir.bySymbol('UPRO')[0]!)).toMatchObject({ assetClass: 'us_etf', currency: 'USD' });
    expect(entryInstrument(dir.bySymbol('AAPL')[0]!)).toMatchObject({ assetClass: 'us_equity', currency: 'USD' });
    expect(entryInstrument(dir.bySymbol('ASELS')[0]!)).toMatchObject({ assetClass: 'bist_equity', currency: 'TRY' });
  });
});
