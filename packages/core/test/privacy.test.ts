import { describe, expect, it } from 'vitest';
import { createSafeLogger, maskAmount, redact, redactObject } from '../src';

describe('maskAmount', () => {
  it('gizli, aralık ve açık modlar', () => {
    expect(maskAmount(123456, 'TRY')).toBe('₺•••••');
    expect(maskAmount(123456, 'TRY', 'bucket')).toBe('₺100 B – 250 B');
    expect(maskAmount(3_000_000, 'USD', 'bucket')).toBe('$2,5 Mn – 5 Mn');
    expect(maskAmount(200_000_000, 'TRY', 'bucket')).toBe('₺100 Mn+');
    expect(maskAmount(1234.5, 'TRY', 'none')).toBe('₺1.234,50');
  });
});

describe('PII sızdırmayan loglama', () => {
  it('metindeki kişisel veriyi ve tutarları maskeler', () => {
    const s = redact('kullanıcı ali@ornek.com TR330006100519786457841326 tel 0532 123 45 67 tckn 10000000146 bakiye ₺12.500,00 ve 300 USD');
    expect(s).not.toMatch(/ali@|3300061|532|10000000146|12\.500|300 USD/);
    expect(s).toContain('[EPOSTA]');
    expect(s).toContain('[IBAN]');
    expect(s).toContain('[TUTAR]');
  });
  it('hassas alanları anahtar adından tanır', () => {
    expect(redactObject({ symbol: 'THYAO', netWorth: 5, nested: { amount: 3, ok: 'x' } }))
      .toEqual({ symbol: 'THYAO', netWorth: '[GİZLİ]', nested: { amount: '[GİZLİ]', ok: 'x' } });
  });
  it('logger her şeyi süzgeçten geçirir', () => {
    const out: unknown[] = [];
    const log = createSafeLogger((l, m, c) => out.push([l, m, c]));
    log.info('giriş: ali@ornek.com', { balance: 10 });
    expect(out[0]).toEqual(['info', 'giriş: [EPOSTA]', { balance: '[GİZLİ]' }]);
  });
});
