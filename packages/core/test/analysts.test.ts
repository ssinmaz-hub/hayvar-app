import { describe, expect, it } from 'vitest';
import marketJson from '../fixtures/market.json';
import {
  ANALYST_SECTION_ALLOWED, analystSourceLine, analystTexts, checkCopy, createHayvarApiProviders, createMockProviders,
  FeatureLockedError, parseAnalysts, ratingRows, targetRows, type MockData,
} from '../src';

const RAW = {
  symbol: 'TST', name: 'Test', source: 'Lisanslı kaynak', as_of: '2026-12-18', analysts: 50,
  ratings: { buy: 44, hold: 5, sell: 1 }, shares: { buy: 0.88, hold: 0.1, sell: 0.02 },
  target: { low: 90, median: 150, high: 300, count: 50, currency: 'USD', horizon_months: 12,
    vs_price: { low: -0.41961, median: -0.03269, high: 0.93461 } },
  price: 155.07, price_currency: 'USD', price_day: '2026-12-18', notes: [],
  disclaimer: "Üçüncü taraf analistlerin görüşlerinin özetidir; Hayvar'ın değerlendirmesi veya yatırım tavsiyesi değildir.",
};

describe('analist görüşleri', () => {
  it('dağılım ve fiyat beklentisi satırları', () => {
    const a = parseAnalysts(RAW);
    expect(analystSourceLine(a)).toBe('50 analist · Kaynak: Lisanslı kaynak · 18 Aralık 2026');
    expect(ratingRows(a).map((r) => `${r.label} ${r.share}`)).toEqual(['Al %88', 'Tut %10', 'Sat %2']);
    expect(targetRows(a)).toEqual([
      { label: 'En yüksek', value: '300,00 USD', diff: 'son fiyatın %93,5 üzerinde' },
      { label: 'Medyan', value: '150,00 USD', diff: 'son fiyatın %3,3 altında' },
      { label: 'En düşük', value: '90,00 USD', diff: 'son fiyatın %42,0 altında' },
    ]);
    expect(targetRows(parseAnalysts({ ...RAW, target: null }))).toEqual([]);
  });

  it('metinler yalnızca analist bölümü istisnasıyla denetimden geçer', () => {
    for (const t of analystTexts(parseAnalysts(RAW))) {
      expect(checkCopy(t, { allow: ANALYST_SECTION_ALLOWED }), t).toEqual([]);
    }
    // istisna yalnızca "hedef fiyat" türü ifadeler içindir; vaat ve aciliyet yine yakalanır
    expect(checkCopy('Hedef fiyat 300', { allow: ANALYST_SECTION_ALLOWED })).toEqual([]);
    expect(checkCopy('Hedef fiyat 300').length).toBeGreaterThan(0);
    expect(checkCopy('Kaçırmayın, hedef fiyat 300', { allow: ANALYST_SECTION_ALLOWED }).length).toBeGreaterThan(0);
  });

  it('örnek veride analist notu yok (uydurma görüş gösterilmez)', async () => {
    const p = createMockProviders(marketJson as unknown as MockData);
    expect(await p.fundamentals.getAnalysts('BIST:THYAO')).toBeNull();
  });

  it('API: 403 -> FeatureLockedError("analyst_consensus"), 404 -> null', async () => {
    const fetchFn = (async (url: string) => ({
      ok: false, status: url.includes('/A/') ? 403 : 404, json: async () => ({}),
    })) as unknown as typeof fetch;
    const p = createHayvarApiProviders({ baseUrl: 'http://x', fetchFn });
    await expect(p.fundamentals.getAnalysts('US:A')).rejects.toMatchObject({ feature: 'analyst_consensus' });
    await expect(p.fundamentals.getAnalysts('US:A')).rejects.toBeInstanceOf(FeatureLockedError);
    expect(await p.fundamentals.getAnalysts('US:B')).toBeNull();
  });
});
