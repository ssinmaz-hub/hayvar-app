import { describe, expect, it } from 'vitest';
import {
  addTransaction, deleteTransaction, draftToTransaction, emptyPortfolio, ensureInstrument, fillFx, guessInstrument,
  LedgerError, transactionKey, updateTransaction, validateDraft,
} from '../src';
import type { Portfolio, TransactionDraft } from '../src';

const TODAY = '2026-12-20';
const base = (): Portfolio => ensureInstrument(emptyPortfolio(), { symbol: 'THYAO', name: 'THY', assetClass: 'bist_equity', currency: 'TRY' }).portfolio;
const d = (x: Partial<TransactionDraft>): TransactionDraft =>
  ({ type: 'buy', instrumentId: 'BIST:THYAO', date: '2025-01-02', quantity: 10, price: 100, currency: 'TRY', fxToTRY: 1, usdTRY: 35, ...x });

describe('doğrulama', () => {
  it('geçerli alış', () => expect(validateDraft(d({}), { today: TODAY, requireFx: true })).toEqual([]));
  it('alan hataları', () => {
    const errs = validateDraft(d({ quantity: 0, price: -1, date: '2027-01-01', commission: -2 }), { today: TODAY });
    expect(errs.map((e) => e.field).sort()).toEqual(['commission', 'date', 'price', 'quantity']);
  });
  it('geçersiz takvim tarihi', () => {
    expect(validateDraft(d({ date: '2025-02-30' }), { today: TODAY })[0]!.field).toBe('date');
  });
  it('gelir işleminde tutar zorunlu', () => {
    expect(validateDraft(d({ type: 'dividend', quantity: undefined, price: undefined }), { today: TODAY })[0]!.field).toBe('amount');
  });
  it('para birimi varlıkla uyuşmalı, döviz işlemde kur zorunlu', () => {
    const inst = base().instruments[0]!;
    const errs = validateDraft(d({ currency: 'USD', fxToTRY: undefined }), { today: TODAY, instrument: inst, requireFx: true });
    expect(errs.map((e) => e.field).sort()).toEqual(['currency', 'fxToTRY']);
  });
});

describe('defter', () => {
  it('ekle, düzenle, sil', () => {
    let p = base();
    const buy = draftToTransaction(d({}), 'b1');
    p = addTransaction(p, buy);
    p = addTransaction(p, draftToTransaction(d({ type: 'sell', date: '2025-03-01', quantity: 4 }), 's1'));
    p = updateTransaction(p, { ...buy, quantity: 12 });
    expect(p.transactions.find((t) => t.id === 'b1')!.quantity).toBe(12);
    p = deleteTransaction(p, 's1');
    expect(p.transactions).toHaveLength(1);
  });
  it('geçmişte eldekinden fazla satışı reddeder', () => {
    const p = addTransaction(base(), draftToTransaction(d({}), 'b1'));
    expect(() => addTransaction(p, draftToTransaction(d({ type: 'sell', date: '2024-12-01', quantity: 1 }), 's0')))
      .toThrow(/1 Aralık 2024 tarihli THYAO satışı/);
  });
  it('satışa dayanak olan alış silinemez, küçültülemez', () => {
    let p = addTransaction(base(), draftToTransaction(d({}), 'b1'));
    p = addTransaction(p, draftToTransaction(d({ type: 'sell', date: '2025-03-01', quantity: 8 }), 's1'));
    expect(() => deleteTransaction(p, 'b1')).toThrow(/silinemez/);
    expect(() => updateTransaction(p, { ...p.transactions[0]!, quantity: 5 })).toThrow(LedgerError);
  });
  it('tanımsız varlık ve tekrarlı kimlik', () => {
    expect(() => addTransaction(base(), draftToTransaction(d({ instrumentId: 'US:QQQ' }), 'x'))).toThrow(/Tanımsız/);
    const p = addTransaction(base(), draftToTransaction(d({}), 'b1'));
    expect(() => addTransaction(p, draftToTransaction(d({}), 'b1'))).toThrow(/Aynı kimlik/);
  });
  it('mükerrer anahtarı kimlikten bağımsız', () => {
    expect(transactionKey(draftToTransaction(d({}), 'a'))).toBe(transactionKey(draftToTransaction(d({}), 'b')));
  });
});

describe('kur doldurma ve varlık tahmini', () => {
  const fx = { getRateOn: async (base: 'USD' | 'EUR') => (base === 'USD' ? 35 : 38) };
  it('TL, USD ve EUR işlemler', async () => {
    expect(await fillFx(d({ fxToTRY: undefined, usdTRY: undefined }), fx)).toMatchObject({ fxToTRY: 1, usdTRY: 35 });
    expect(await fillFx(d({ currency: 'USD', fxToTRY: undefined, usdTRY: undefined }), fx)).toMatchObject({ fxToTRY: 35, usdTRY: 35 });
    expect(await fillFx(d({ currency: 'EUR', fxToTRY: undefined, usdTRY: undefined }), fx)).toMatchObject({ fxToTRY: 38, usdTRY: 35 });
    expect(await fillFx(d({ currency: 'USD', fxToTRY: 36, usdTRY: 36 }), fx)).toMatchObject({ fxToTRY: 36 }); // elle girilen korunur
  });
  it('sembolden tahmin', () => {
    expect(guessInstrument('GRAM')).toMatchObject({ assetClass: 'gold', confident: true });
    expect(guessInstrument('QQQ', 'USD').assetClass).toBe('us_equity');
    expect(guessInstrument('TTE').assetClass).toBe('tefas_fund');
    expect(guessInstrument('THYAO.IS').assetClass).toBe('bist_equity');
  });
  it('ensureInstrument aynı varlığı iki kez eklemez', () => {
    const p1 = base();
    const { portfolio } = ensureInstrument(p1, { symbol: 'thyao', name: 'x', assetClass: 'bist_equity', currency: 'TRY' });
    expect(portfolio.instruments).toHaveLength(1);
  });
});
