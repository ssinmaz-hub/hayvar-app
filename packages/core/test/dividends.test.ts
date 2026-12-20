import { describe, expect, it } from 'vitest';
import raw from '../fixtures/dividends.json';
import { qChange, cellTone, compactMoney, parseDividendList, sortDividendRows, trendTint } from '../src';

const list = parseDividendList(raw as Record<string, unknown>);

describe('temettü listesi', () => {
  it('örnek veri çözümlenir: 5 yıl, yıllık verim ve 3 yıllık finansal hücre', () => {
    expect(list.rows.length).toBeGreaterThan(20);
    expect(list.years).toHaveLength(5);
    for (const r of list.rows) {
      expect(r.years.map((y) => y.year)).toEqual(list.years);
      expect(r.financials.length).toBeLessThanOrEqual(3);
      expect(r.paidYears).toBeGreaterThan(0);
      for (const y of r.years) {
        const ys = y.payments.map((p) => p.yield).filter((v): v is number => v !== null);
        if (ys.length) expect(y.yield).toBeCloseTo(ys.reduce((a, b) => a + b, 0) / ys.length, 9);   // ortalama
        else expect(y.yield).toBeNull();
      }
    }
  });

  it('bankalarda FAVÖK yok, net kâr var', () => {
    const b = list.rows.find((r) => r.symbol === 'GARAN');
    if (!b) return;
    expect(b.ebitdaNote).toBeTruthy();
    expect(b.financials.every((c) => c.ebitda === null && c.netIncome !== null)).toBe(true);
  });

  it('renk: yükseliş yeşil, düşüş kırmızı, çelişki nötr, veri yoksa renksiz', () => {
    expect(trendTint(1).bg).toMatch(/^rgba\(18,122,75,0\.50\)$/);
    expect(trendTint(-1).bg).toMatch(/^rgba\(180,35,24,0\.50\)$/);
    expect(trendTint(0.2).bg).toMatch(/0\.20\)$/);
    expect(trendTint(0).bg).toBe('#F1EFE7');
    expect(trendTint(null).bg).toBe('transparent');
  });

  it('ton ölçütü seçilir', () => {
    const c = { year: 2025, ebitda: null, netIncome: null, toneNominal: 0.5, toneUsd: -0.5 };
    expect(cellTone(c, 'usd')).toBe(-0.5);
    expect(cellTone(c, 'nominal')).toBe(0.5);
  });

  it('çeyrekler: 4 çeyrek, açıklanmayan boş, 9 ay karşılaştırması', () => {
    const r = list.rows.find((x) => x.symbol === 'TOASO')!;
    expect(r.quarterly.quarters.map((c) => c.q)).toEqual([1, 2, 3, 4]);
    expect(r.quarterly.reported).toEqual(r.quarterly.quarters.filter((c) => c.reported).map((c) => c.q));
    expect(r.quarterly.quarters.some((c) => !c.reported)).toBe(true);        // 4. çeyrek henüz yok
    const y = r.quarterly.ytd.revenue!;
    expect(y.prev).toBeGreaterThan(0);
    expect(y.changeNominal).toBeCloseTo((y.value - y.prev!) / y.prev!, 9);
    expect(qChange(y, 'usd')).toBe(y.changeUsd);
  });

  it('tutar kısaltması ve sıralama', () => {
    expect(compactMoney(627466895000, 'TRY')).toBe('627,47 Mr ₺');
    expect(compactMoney(-1200000, 'USD')).toBe('-1,2 Mn $');
    const byAvg = sortDividendRows(list.rows, 'avg');
    expect(byAvg[0]!.avgYield).toBeGreaterThanOrEqual(byAvg[1]!.avgYield);
    expect(sortDividendRows(list.rows, 'name')[0]!.symbol <= sortDividendRows(list.rows, 'name')[1]!.symbol).toBe(true);
  });
});
