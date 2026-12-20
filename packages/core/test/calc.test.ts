import { describe, expect, it } from 'vitest';
import { buildPositions, fxBreakdown, maxDrawdown, realReturn, realReturnFromLots, summarizePortfolio, TransactionError, annualized } from '../src';
import type { FxSnapshot, Portfolio, Quote, Transaction } from '../src';

const tx = (p: Partial<Transaction> & Pick<Transaction, 'id' | 'type' | 'date'>): Transaction =>
  ({ instrumentId: 'X', currency: 'TRY', fxToTRY: 1, usdTRY: 30, ...p });

describe('FIFO pozisyonlar', () => {
  it('satış en eski lottan düşer, komisyon maliyete girer', () => {
    const pos = buildPositions([
      tx({ id: '1', type: 'buy', date: '2025-01-01', quantity: 10, price: 100, commission: 10 }),
      tx({ id: '2', type: 'buy', date: '2025-02-01', quantity: 10, price: 120 }),
      tx({ id: '3', type: 'sell', date: '2025-03-01', quantity: 15, price: 130, commission: 15 }),
    ]).get('X')!;
    expect(pos.quantity).toBe(5);
    expect(pos.costTRY).toBeCloseTo(600);
    expect(pos.realized.costTRY).toBeCloseTo(10 * 101 + 5 * 120);
    expect(pos.realized.pnlTRY).toBeCloseTo(1935 - 1610);
    expect(pos.fees.commissionTRY).toBe(25);
  });
  it('eldekinden fazla satışı reddeder', () => {
    expect(() => buildPositions([
      tx({ id: '1', type: 'buy', date: '2025-01-01', quantity: 1, price: 1 }),
      tx({ id: '2', type: 'sell', date: '2025-01-02', quantity: 2, price: 1 }),
    ])).toThrow(TransactionError);
  });
  it('gelir ve stopaj ayrı izlenir', () => {
    const pos = buildPositions([
      tx({ id: '1', type: 'dividend', date: '2025-01-01', amount: 100 }),
      tx({ id: '2', type: 'tax_withheld', date: '2025-01-01', amount: 15 }),
    ]).get('X')!;
    expect(pos.income).toMatchObject({ grossTRY: 100, taxTRY: 15 });
  });
});

describe('net değer ve kur etkisi', () => {
  const portfolio: Portfolio = {
    id: 'p', name: 'p',
    instruments: [
      { id: 'US:A', symbol: 'A', name: 'A', assetClass: 'us_etf', currency: 'USD' },
      { id: 'BIST:B', symbol: 'B', name: 'B', assetClass: 'bist_equity', currency: 'TRY' },
    ],
    transactions: [
      { id: '1', instrumentId: 'US:A', type: 'buy', date: '2024-01-01', quantity: 10, price: 100, currency: 'USD', fxToTRY: 30, usdTRY: 30 },
      { id: '2', instrumentId: 'BIST:B', type: 'buy', date: '2024-01-01', quantity: 100, price: 10, currency: 'TRY', fxToTRY: 1, usdTRY: 30 },
    ],
    cash: [{ id: 'c', name: 'nakit', currency: 'USD', amount: 100, assetClass: 'cash' }],
    liabilities: [{ id: 'l', name: 'kart', kind: 'credit_card', currency: 'TRY', outstanding: 4000 }],
  };
  const quotes: Quote[] = [
    { instrumentId: 'US:A', price: 120, currency: 'USD', asOf: '2026-01-01T00:00:00Z', source: 't' },
    { instrumentId: 'BIST:B', price: 12, currency: 'TRY', asOf: '2026-01-01T00:00:00Z', source: 't' },
  ];
  const fx: FxSnapshot = { asOf: '2026-01-01T00:00:00Z', toTRY: { TRY: 1, USD: 40, EUR: 45 }, source: 't' };
  const opts = { today: '2026-01-01', nowISO: '2026-01-01T01:00:00Z' };

  it('TL görünümü: USD varlıkta kur kazancı ayrışır', () => {
    const s = summarizePortfolio(portfolio, quotes, fx, { ...opts, view: 'TRY' });
    const a = s.holdings.find((h) => h.instrument.id === 'US:A')!;
    expect(a.marketValue).toBe(48_000);
    expect(a.cost).toBe(30_000);
    expect(a.unrealizedPct).toBeCloseTo(0.6);
    expect(a.fxBreakdown!.localReturn).toBeCloseTo(0.2);
    expect(a.fxBreakdown!.fxReturn).toBeCloseTo(1 / 3);
    expect(s.grossAssets).toBe(48_000 + 1_200 + 4_000);
    expect(s.netWorth).toBe(53_200 - 4_000);
    expect(s.allocation.reduce((x, y) => x + y.weight, 0)).toBeCloseTo(1);
    expect(s.warnings).toEqual([]);
  });
  it('USD görünümü: TL varlıkta kur kaybı görünür', () => {
    const s = summarizePortfolio(portfolio, quotes, fx, { ...opts, view: 'USD' });
    const b = s.holdings.find((h) => h.instrument.id === 'BIST:B')!;
    expect(b.marketValue).toBe(30);
    expect(b.cost).toBeCloseTo(1000 / 30);
    expect(b.unrealizedPct).toBeCloseTo(-0.1);
    expect(s.liabilities).toBe(100);
  });
  it('eksik ve eski fiyat uyarısı', () => {
    const s = summarizePortfolio(portfolio, quotes.slice(0, 1), fx, { view: 'TRY', today: '2026-01-10', nowISO: '2026-01-10T00:00:00Z' });
    expect(s.warnings.some((w) => w.includes('B: fiyat yok'))).toBe(true);
    expect(s.warnings.some((w) => w.includes('fiyat eski'))).toBe(true);
  });
});

describe('getiri ve düşüş', () => {
  it('reel getiri', () => {
    expect(realReturn(0.5, 100, 150)).toBeCloseTo(0);
    expect(realReturnFromLots([{ date: '2024-01-01', quantity: 1, unitCost: 1000, unitCostTRY: 1000, unitCostUSD: 33 }],
      1200, { '2024-01': 100, '2026-01': 150 }, '2026-01-15')).toBeCloseTo(-0.2);
  });
  it('kur ayrıştırma çarpımsal', () => {
    const b = fxBreakdown(100, 120, 3000, 4800);
    expect((1 + b.localReturn) * (1 + b.fxReturn) - 1).toBeCloseTo(b.totalTRY);
  });
  it('maksimum düşüş', () => {
    const dd = maxDrawdown([100, 120, 90, 130, 117].map((value, i) => ({ date: `2026-01-0${i + 1}`, value })));
    expect(dd.maxDrawdown).toBeCloseTo(-0.25);
    expect(dd).toMatchObject({ peakDate: '2026-01-02', troughDate: '2026-01-03', recoveredDate: '2026-01-04' });
    expect(dd.currentDrawdown).toBeCloseTo(-0.1);
    expect(maxDrawdown([]).maxDrawdown).toBe(0);
  });
  it('bir yıldan kısa dönemde yıllıklandırma yapılmaz', () => {
    expect(annualized(0.1, '2026-01-01', '2026-06-01')).toBeNull();
    expect(annualized(0.21, '2024-01-01', '2026-01-01')).toBeCloseTo(0.1, 2);
  });
});

describe('ücretler', () => {
  it('saklama ücreti toplam getiriden düşülür, maliyete eklenmez', () => {
    const p: Portfolio = { id: 'p', name: 'p', cash: [], liabilities: [],
      instruments: [{ id: 'X', symbol: 'X', name: 'X', assetClass: 'bist_equity', currency: 'TRY' }],
      transactions: [
        tx({ id: '1', type: 'buy', date: '2025-01-01', quantity: 10, price: 100 }),
        tx({ id: '2', type: 'custody_fee', date: '2025-06-01', amount: 20 }),
        tx({ id: '3', type: 'fee', date: '2025-06-02', amount: 30 }),
      ] };
    const s = summarizePortfolio(p, [{ instrumentId: 'X', price: 110, currency: 'TRY', asOf: '2026-01-01T00:00:00Z', source: 't' }],
      { asOf: '2026-01-01T00:00:00Z', toTRY: { TRY: 1, USD: 40, EUR: 45 }, source: 't' }, { view: 'TRY', today: '2026-01-01', nowISO: '2026-01-01T01:00:00Z' });
    const h = s.holdings[0]!;
    expect(h.cost).toBe(1000);
    expect(h.unrealizedPct).toBeCloseTo(0.1);
    expect(h.totalReturnPct).toBeCloseTo((100 - 50) / 1000);
    expect(s.totals.custody).toBe(50);
  });
});
