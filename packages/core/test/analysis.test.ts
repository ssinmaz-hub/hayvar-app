import { describe, expect, it } from 'vitest';
import marketJson from '../fixtures/market.json';
import {
  analysisTexts, checkCopy, createHayvarApiProviders, createMockProviders, differenceText, FeatureLockedError,
  modelValueText, parseFairValue, parseHealth, previousText, rangeText, ratingText, type MockData,
} from '../src';

const market = marketJson as unknown as MockData;
const FV = {
  symbol: 'TST', price: 100, price_day: '2025-06-30', price_currency: 'USD', fiscal_year: 2024,
  fair_value: 112.345, low: 90, high: 130, difference: 0.12345, models_used: 3,
  assumptions: ['Özkaynak maliyeti %10,0'], notes: ['Model değeri geçmiş veriye ve varsayımlara dayanır; al/sat önerisi veya fiyat tahmini değildir.'],
  models: [
    { key: 'dcf', label: 'İndirgenmiş nakit akışı', value: 90, status: 'ok', formula: 'f', inputs: [], assumptions: [],
      sensitivity: { r_minus_1: 105, r_plus_1: 80 } },
    { key: 'ddm', label: 'Temettü indirgeme', value: null, status: 'not_meaningful', formula: 'f', inputs: [], assumptions: [] },
    { key: 'pe_history', label: 'Geçmiş F/K medyanı', value: 900, status: 'outlier', formula: 'f', inputs: [], assumptions: [] },
  ],
};
const H = {
  symbol: 'TST', status: 'ok', fiscal_year: 2024, score: 68.4, rating: 3.736, label: 'İyi', checks_used: 9,
  categories: [{ key: 'profitability', label: 'Kârlılık', weight: 0.3, score: 80,
    checks: [{ key: 'net_margin', label: 'Net kâr marjı', category: 'profitability', unit: '%', value: 0.16, score: 80,
      rule: '%0,0 ve altı 0 puan, %20,0 ve üstü 100 puan', text: '%16,0' }] }],
  previous: { fiscal_year: 2023, rating: 4.4, change: -0.664 },
  highlights: [{ kind: 'strength', text: 'Net kâr marjı %16,0' }], notes: ['Skor yatırım önerisi değildir.'],
};

describe('adil değer', () => {
  it('yanıtı çevirir ve olgusal metin üretir', () => {
    const fv = parseFairValue(FV);
    expect(fv.value).toBe(112.345);
    expect(fv.models[0]!.sensitivity).toEqual({ rMinus1: 105, rPlus1: 80 });
    expect(differenceText(fv)).toBe('Model değeri fiyatın %12,3 üzerinde');
    expect(differenceText({ ...fv, difference: -0.3 })).toBe('Model değeri fiyatın %30,0 altında');
    expect(rangeText(fv)).toBe('Model aralığı 90,00 USD – 130,00 USD · 3 model');
    expect(modelValueText(fv.models[0]!, 'USD')).toBe('90,00 USD');
    expect(modelValueText(fv.models[2]!, 'USD')).toBe('Uç değer, dışlandı');   // sayı gösterilmez
    expect(modelValueText(fv.models[1]!, 'USD')).toBe('Uygun değil');
  });
  it('hiç model yoksa fark metni yok', () => {
    expect(differenceText(parseFairValue({ ...FV, fair_value: null, difference: null }))).toBeNull();
  });
});

describe('sağlık skoru', () => {
  it('yanıtı çevirir', () => {
    const h = parseHealth(H);
    expect(ratingText(h)).toBe('3,7 / 5');
    expect(previousText(h)).toBe("FY2023'e göre 0,7 puan azaldı");
    expect(h.categories[0]!.checks[0]!.text).toBe('%16,0');
    expect(parseHealth({ symbol: 'X', status: 'insufficient', notes: [] }).status).toBe('insufficient');
  });
});

describe('analiz metinleri uyum denetimi', () => {
  it('örnek ve gerçek motor çıktısındaki tüm metinler denetimden geçer', async () => {
    const p = createMockProviders(market);
    const ids = Object.keys(market.fairValues ?? {});
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      const texts = analysisTexts(await p.fundamentals.getFairValue(id), await p.fundamentals.getHealth(id));
      expect(texts.length).toBeGreaterThan(10);
      for (const t of texts) expect(checkCopy(t), t).toEqual([]);
    }
    for (const t of analysisTexts(parseFairValue(FV), parseHealth(H))) expect(checkCopy(t), t).toEqual([]);
  });
});

describe('API sağlayıcısı', () => {
  const resp = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body }) as Response;
  it('403 -> FeatureLockedError, 404 -> null, fon -> istek yok', async () => {
    const calls: string[] = [];
    const fetchFn = (async (url: string) => {
      calls.push(url);
      if (url.endsWith('/THYAO/fair-value')) return resp(403);
      if (url.endsWith('/THYAO/health')) return resp(200, H);
      return resp(404);
    }) as unknown as typeof fetch;
    const p = createHayvarApiProviders({ baseUrl: 'http://x', fetchFn, headers: () => ({ 'X-User-Id': '1' }) });
    await expect(p.fundamentals.getFairValue('BIST:THYAO')).rejects.toBeInstanceOf(FeatureLockedError);
    await expect(p.fundamentals.getFairValue('BIST:THYAO')).rejects.toMatchObject({ feature: 'fair_value' });
    expect((await p.fundamentals.getHealth('BIST:THYAO'))!.label).toBe('İyi');
    expect(await p.fundamentals.getHealth('US:NOPE')).toBeNull();
    expect(await p.fundamentals.getFairValue('TEFAS:AFT')).toBeNull();
    expect(calls.some((c) => c.includes('AFT'))).toBe(false);
  });
});
