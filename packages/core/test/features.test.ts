import { describe, expect, it } from 'vitest';
import portfolioJson from '../fixtures/portfolio.json';
import marketJson from '../fixtures/market.json';
import alertsJson from '../fixtures/alerts.json';
import {
  assertNoAmounts, buildBriefing, buildShareLink, canAddAlert, CardPrivacyError, checkCopy, compareToCommunity,
  createMockProviders, declarationHints, dividendCalendarSchema, estimateWithholding, evaluateAlerts, findRule,
  mergeAttribution, parseDeepLink, percentileRank, portfolioCard, summarizePortfolio, verificationCard, withFallback,
  createHayvarApiProviders, NotConnectedError,
} from '../src';
import type { AlertRule, CorporateEvent, MockData, NewsItem, Portfolio, PricePoint, Quote } from '../src';

const portfolio = portfolioJson as unknown as Portfolio;
const market = marketJson as unknown as MockData;
const NOW = '2026-12-19T06:00:00Z';
const summary = summarizePortfolio(portfolio, market.quotes, market.fx, { view: 'TRY', today: '2026-12-19', cpi: market.cpi, nowISO: NOW });
const names = new Map(portfolio.instruments.map((i) => [i.id, i.symbol]));

describe('örnek portföy', () => {
  it('tutarlı bir özet üretir', () => {
    expect(summary.netWorth).toBeCloseTo(summary.grossAssets - summary.liabilities);
    expect(summary.holdings.reduce((s, h) => s + h.weight, 0) + summary.cash.reduce((s, c) => s + c.weight, 0)).toBeCloseTo(1);
    expect(summary.warnings).toEqual([]);
    const thy = summary.holdings.find((h) => h.instrument.symbol === 'THYAO')!;
    expect(thy.quantity).toBe(110);                 // 100 + 50 - 40
    const qqq = summary.holdings.find((h) => h.instrument.symbol === 'QQQ')!;
    expect(qqq.fxBreakdown).toBeDefined();
    expect(qqq.realReturnPct).not.toBeNull();
    expect(summary.totals.taxWithheld).toBeCloseTo(33 + 1.7 * 42.9);
  });
});

describe('alarmlar', () => {
  const ctx = {
    now: NOW,
    quotes: new Map(market.quotes.map((q: Quote) => [q.instrumentId, q])),
    names,
    fx: { USDTRY: market.fx.toTRY.USD },
    rates: market.rates,
    events: market.events as CorporateEvent[],
    summary,
    history: new Map(Object.entries(market.history) as [string, PricePoint[]][]),
  };
  const rules = alertsJson as AlertRule[];
  const fired = evaluateAlerts(rules, ctx);
  const ids = fired.map((e) => e.ruleId);

  it('beklenen alarmlar çalar', () => {
    expect(ids).toContain('a1');                    // THYAO 337,75 >= 335
    expect(ids).toContain('a2');                    // TQQQ +%2,8
    expect(ids).toContain('a3');                    // ASELS hak kullanım 5 gün sonra
    expect(ids).toContain('a5');                    // USD/TRY 51,37 > 50
    expect(ids).toContain('a6');                    // TQQQ zirveden %11 aşağıda
    expect(ids).not.toContain('a7');                // bilanço 69 gün sonra, eşik 14
    for (const e of fired) expect(checkCopy(e.title + e.body)).toEqual([]);
  });
  it('tek seferlik alarm tekrar çalmaz, bekleme süreli olan süre dolunca çalar', () => {
    const again = rules.map((r) => ({ ...r, lastFiredAt: NOW }));
    expect(evaluateAlerts(again, ctx)).toEqual([]);
    const later = evaluateAlerts(again, { ...ctx, now: '2026-12-20T06:00:00Z' }).map((e) => e.ruleId);
    expect(later).toEqual(['a2']);
  });
  it('plan limiti', () => {
    expect(canAddAlert('price_above', rules, 1)).toBe(false);
    expect(canAddAlert('price_above', rules, 2)).toBe(true);
    expect(canAddAlert('price_above', rules, null)).toBe(true);
    expect(canAddAlert('price_above', [], 0)).toBe(false);
  });
});

describe('uyum denetimi', () => {
  it('getiri vaadi ve yönlendirmeyi yakalar', () => {
    for (const bad of ['Garantili getiri fırsatı', 'Bu hisse uçacak!', 'Kesin kazanç', 'Risksiz yatırım',
      '%40 kazandırır', 'Hemen al, kaçırma', 'Şimdi almalısınız', '10 kat kazan', 'Hisse ucuz kaldı',
      'Pahalı görünüyor', 'Hedef fiyat 500', 'Yükseliş potansiyeli %40', 'İskontolu işlem görüyor']) {
      expect(checkCopy(bad).length, bad).toBeGreaterThan(0);
    }
  });
  it('olgusal metinlere izin verir', () => {
    for (const ok of ['THYAO günlük +%2,0', 'Temettü hak kullanım 5 gün sonra', 'USD/TRY 50,0000 üstünde',
      'Zirveden %11,1 aşağıda', 'Alış maliyetine göre getiri %12,5',
      'Model değeri fiyatın %23 üzerinde', 'Modeller arasındaki fark büyük; tahminin belirsizliği yüksek.',
      'ABD 10 yıllık tahvil faizi %5,0']) {
      expect(checkCopy(ok), ok).toEqual([]);
    }
  });
});

describe('karar kartları', () => {
  it('portföy kartı tutar içermez', () => {
    const card = portfolioCard(summary, { history: market.history['BIST:THYAO'] });
    const text = JSON.stringify(card);
    expect(text).not.toMatch(/₺|\$\d/);
    expect(card.disclaimer).toBe('Yatırım tavsiyesi değildir.');
    expect(card.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(card.allocation!.reduce((s, a) => s + a.weight, 0)).toBeCloseTo(1);
  });
  it('tutar sızarsa kart üretilmez', () => {
    expect(() => assertNoAmounts({ title: 'Portföyüm ₺1.250.000', metrics: [], assumptions: [] })).toThrow(CardPrivacyError);
    expect(() => assertNoAmounts({ title: 'x', metrics: [{ label: 'Değer', value: '1.250.000' }], assumptions: [] })).toThrow(CardPrivacyError);
    expect(() => assertNoAmounts({ title: 'x', metrics: [{ label: 'F/K', value: '8,5x' }], assumptions: [] })).not.toThrow();
  });
  it('doğrulama kartı: kaldıraç notu ve düşüş', () => {
    const card = verificationCard({ symbol: 'TQQQ', name: 'ProShares UltraPro QQQ', assetClass: 'us_etf', asOf: NOW,
      history: market.history['US:TQQQ']!, leverage: 3, expenseRatio: 0.0084, sources: ['örnek'] });
    const dd = card.metrics.find((m) => m.label === 'En büyük düşüş')!;
    expect(dd.value).toBe('-%40,8');                // 120 -> 71
    expect(card.metrics.find((m) => m.label === 'Kaldıraç')!.hint).toMatch(/yeniden dengelenir/);
  });
});

describe('brifing', () => {
  it('kaynaklı, tarih damgalı, tutarı maskeli ve 2 dakikanın altında', () => {
    const b = buildBriefing({
      kind: 'morning', now: NOW, summary, quotes: market.quotes, names,
      indicators: [{ key: 'USDTRY', label: 'USD/TRY', value: 51.365, changePct: 0.002, decimals: 4, asOf: market.fx.asOf, source: 'örnek' }],
      events: market.events as CorporateEvent[], news: market.news as NewsItem[],
    });
    expect(b.readingSeconds).toBeLessThanOrEqual(120);
    expect(b.sources.length).toBeGreaterThan(0);
    expect(JSON.stringify(b.sections)).toContain('₺•••••');
    expect(b.sections.map((s) => s.id)).toEqual(['market', 'portfolio', 'calendar', 'news']);
  });
});

describe('vergi bilgilendirme', () => {
  it('işlem tarihine göre doğru kural', () => {
    expect(findRule('bist_dividend', '2024-06-01')!.rate).toBe(0.10);
    expect(findRule('bist_dividend', '2025-06-01')!.rate).toBe(0.15);
    expect(findRule('fund_gain', '2025-06-01', 'hisse_yogun')!.rate).toBe(0);
  });
  it('oranı doğrulanmamış gelirde tahmin göstermez', () => {
    const e = estimateWithholding('fund_gain', 1000, '2025-06-01', 'para_piyasasi');
    expect(e.withheld).toBeNull();
    expect(estimateWithholding('bist_dividend', 1000, '2025-06-01').verified).toBe(false);
  });
  it('beyan ipuçları', () => {
    expect(declarationHints(2026, { foreign_dividend: 100 })[0]).toMatch(/beyan/);
  });
});

describe('büyüme', () => {
  it('web ve uygulama bağlantılarını çözer, UTM yakalar', () => {
    const r = parseDeepLink('https://hayvar.app/v/tqqq?utm_source=yt&utm_medium=video&utm_campaign=etf-serisi&ref=Kanal1', NOW);
    expect(r.route).toEqual({ screen: 'verify', symbol: 'TQQQ' });
    expect(r.attribution).toMatchObject({ source: 'youtube', medium: 'video', campaign: 'etf-serisi', creator: 'kanal1', landing: 'v/tqqq' });
    expect(parseDeepLink('hayvar://asset/THYAO', NOW)).toMatchObject({ route: { screen: 'asset', symbol: 'THYAO' }, attribution: null });
    expect(parseDeepLink('bozuk', NOW).route).toEqual({ screen: 'home' });
  });
  it('ilk dokunuş 30 gün korunur', () => {
    const a = parseDeepLink('https://hayvar.app/?utm_source=ig', '2026-12-01T00:00:00Z').attribution!;
    const b = parseDeepLink('https://hayvar.app/?utm_source=yt', '2026-12-10T00:00:00Z').attribution!;
    expect(mergeAttribution({ first: a }, b)).toEqual({ first: a, last: b });
  });
  it('paylaşım bağlantısı üretir', () => {
    expect(buildShareLink('https://hayvar.app', { screen: 'verify', symbol: 'QQQ' }, { source: 'instagram', medium: 'reels', creator: 'k1' }))
      .toBe('https://hayvar.app/v/QQQ?utm_source=instagram&utm_medium=reels&ref=k1');
  });
  it('temettü takvimi şeması', () => {
    const { rows, jsonLd } = dividendCalendarSchema(2026, market.events as CorporateEvent[], names, new Map([['BIST:ASELS', 354.25]]));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.yieldOnPrice).toBeCloseTo(1.25 / 354.25);
    expect(jsonLd.itemListElement).toHaveLength(1);
  });
  it('anonim kıyaslama küçük örneklemde sonuç vermez', () => {
    expect(percentileRank(0.5, [0.1, 0.9], 50)).toBeNull();
    const dist = Array.from({ length: 100 }, (_, i) => i / 100);
    expect(percentileRank(0.5, dist)).toBeCloseTo(0.505);
    expect(compareToCommunity({ equity: 0.5 }, { equity: dist })[0]!.median).toBe(0.5);
  });
});

describe('adaptörler', () => {
  it('mock sağlayıcı fixture verisi döndürür', async () => {
    const p = createMockProviders(market);
    expect((await p.market.getQuotes(['BIST:THYAO']))[0]!.price).toBe(337.75);
    expect(await p.fx.getRateOn('USD', '2025-06-01')).toBe(35.3);
    expect((await p.disclosures.getNews(['BIST:ASELS'], '2026-12-01')).map((n) => n.id)).toEqual(['n2', 'n3']); // makro + ASELS
  });
  it('Hayvar API: bağlı olmayan kaynak yedeğe düşer', async () => {
    const fakeFetch = (async (url: string) => {
      const u = String(url);
      const body = u.endsWith('/api/fx/latest') ? { day: '2026-12-19', rates: { USD: 51.365, EUR: 55.19 } } : {};
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const api = createHayvarApiProviders({ baseUrl: 'http://x', fetchFn: fakeFetch });
    expect((await api.fx.getSnapshot()).toTRY.USD).toBe(51.365);
    await expect(api.disclosures.getNews([], NOW)).rejects.toBeInstanceOf(NotConnectedError);
    const combined = withFallback(api, createMockProviders(market));
    expect(await combined.disclosures.getNews([], '2026-12-01')).toHaveLength(3);
  });
});

describe('AI özet kartı', async () => {
  const { rulesSummaryCard, validateAiCard, isPublishable } = await import('../src');
  it('her madde bir kaynağa bağlı ve yayımlanabilir', () => {
    const c = rulesSummaryCard('Portföy haberleri', market.news as NewsItem[], NOW);
    expect(c.bullets).toHaveLength(3);
    expect(c.bullets.every((b) => c.sources[b.sourceIndex])).toBe(true);
    expect(isPublishable(c)).toBe(true);
  });
  it('kaynaksız veya vaat içeren madde kartı durdurur', () => {
    const c = rulesSummaryCard('x', market.news as NewsItem[], NOW);
    const bad = validateAiCard({ ...c, bullets: [...c.bullets, { text: 'Bu hisse kesin kazanç sağlar', sourceIndex: 9 }] });
    expect(bad.complianceIssues.map((i) => i.code).sort()).toEqual(['certain', 'no_source']);
    expect(isPublishable(bad)).toBe(false);
  });
});
