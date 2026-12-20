import { describe, expect, it } from 'vitest';
import marketJson from '../fixtures/market.json';
import {
  assertNoAmounts, createHayvarApiProviders, createMockProviders, FeatureLockedError, inputText, metric, parseValuation,
  valuationCardFields, valuationText, verificationCard, type MockData,
} from '../src';

const market = marketJson as unknown as MockData;
const RAW = {
  symbol: 'TST', name: 'Test AŞ', price: 200, price_day: '2025-06-30', price_currency: 'TRY', reporting_currency: 'USD',
  fiscal_year: 2024, basis: 'Son yıllık rapor', notes: ['not 1'], data_notes: ['veri notu'],
  metrics: [
    { key: 'pe', label: 'F/K', unit: 'x', value: 20, status: 'ok', formula: 'F/K = piyasa değeri / net kâr',
      inputs: [{ label: 'Net kâr', value: 2_910_000_000, unit: 'USD', period: '2024', source: 'SEC 10-K' },
        { label: 'Hisse adedi', value: 1_373_278_203, unit: 'adet' }, { label: 'TRY→USD kur', value: 0.0194681, unit: 'kur' }] },
    { key: 'pb', label: 'PD/DD', unit: 'x', value: null, status: 'negative', formula: 'f', inputs: [] },
    { key: 'ev_ebitda', label: 'FD/FAVÖK', unit: 'x', value: null, status: 'not_meaningful', formula: 'f', inputs: [], note: 'Banka' },
    { key: 'dividend_yield', label: 'Temettü verimi', unit: '%', value: 0.041, status: 'ok', formula: 'f', inputs: [] },
  ],
  history: [{ fiscal_year: 2024, period_end: '2024-12-31', pe: 15, pb: 2, ev_ebitda: null, dividend_yield: 0.03 }],
  medians: { pe: { value: 12.34, years: 5 }, dividend_yield: null },
};

describe('değerleme', () => {
  it('API yanıtını çevirir, medyanı çarpana bağlar ve notları birleştirir', () => {
    const v = parseValuation(RAW);
    expect(v.priceDay).toBe('2025-06-30');
    expect(metric(v, 'pe')!.median).toEqual({ value: 12.34, years: 5 });
    expect(metric(v, 'dividend_yield')!.median).toBeNull();
    expect(v.history[0]!.evEbitda).toBeNull();
    expect(v.notes).toEqual(['not 1', 'veri notu']);
  });

  it('hesaplanamayan çarpan için sayı değil durum gösterir', () => {
    const v = parseValuation(RAW);
    expect(valuationText(metric(v, 'pe')!)).toBe('20,0x');
    expect(valuationText(metric(v, 'pb')!)).toBe('Negatif');
    expect(valuationText(metric(v, 'ev_ebitda')!)).toBe('Anlamlı değil');
    expect(valuationText(metric(v, 'dividend_yield')!)).toBe('%4,1');
    expect(valuationText({ ...metric(v, 'pe')!, value: null, status: 'negative' })).toBe('Zarar');
  });

  it('girdileri okunur biçimde yazar', () => {
    const [ni, sh, fx] = metric(parseValuation(RAW), 'pe')!.inputs;
    expect(inputText(ni!)).toBe('Net kâr · 2,91 Mr USD · 2024 · SEC 10-K');
    expect(inputText(sh!)).toBe('Hisse adedi · 1,37 Mr adet');
    expect(inputText(fx!)).toBe('TRY→USD kur · 0,0195');
  });

  it('karta yalnızca hesaplanmış çarpanlar ve medyan ipucu gider; tutar içermez', () => {
    const v = parseValuation(RAW);
    const fields = valuationCardFields(v);
    expect(fields.map((f) => f.label)).toEqual(['F/K', 'Temettü verimi']);
    expect(fields[0]!.hint).toBe('5 yıl medyanı 12,3x');
    const card = verificationCard({ symbol: 'TST', name: 'Test AŞ', assetClass: 'bist_equity', asOf: '2025-06-30T15:00:00Z',
      history: [], valuation: v, sources: ['Yahoo'] });
    expect(() => assertNoAmounts(card)).not.toThrow();
    expect(card.assumptions[0]).toMatch(/2024 yıllık raporu ve 30 Haziran 2025 fiyatıyla/);
    expect(card.dataSources).toContain('Hayvar API');
    expect(card.metrics.some((m) => m.label === 'En büyük düşüş')).toBe(false);   // fiyat geçmişi yok
  });

  it('örnek veride THYAO çarpanları var, fon için yok', async () => {
    const p = createMockProviders(market);
    const v = await p.fundamentals.getValuation('BIST:THYAO');
    expect(v?.reportingCurrency).toBe('USD');
    expect(metric(v, 'pe')?.status).toBe('ok');
    expect(await p.fundamentals.getValuation('TEFAS:ORN')).toBeNull();
  });

  it('API: plan kapalıysa FeatureLockedError, fon için istek atmaz', async () => {
    const calls: string[] = [];
    const fetchFn = (async (url: string) => {
      calls.push(url);
      return new Response('{}', { status: 403 });
    }) as unknown as typeof fetch;
    const api = createHayvarApiProviders({ baseUrl: 'http://x', fetchFn });
    await expect(api.fundamentals.getValuation('BIST:THYAO')).rejects.toBeInstanceOf(FeatureLockedError);
    expect(await api.fundamentals.getValuation('TEFAS:ORN')).toBeNull();
    expect(calls).toEqual(['http://x/api/securities/THYAO/valuation']);
  });
});
