import { describe, expect, it } from 'vitest';
import { formatCompact, formatMoney, formatMultiple, formatPercent, formatTRDate, formatTRDateTime, formatTRNumber, parseTRNumber } from '../src';

describe('Türkçe sayı biçimi', () => {
  it('binlik nokta, ondalık virgül', () => {
    expect(formatTRNumber(1234567.891)).toBe('1.234.567,89');
    expect(formatTRNumber(0.5)).toBe('0,50');
    expect(formatTRNumber(-1234.5)).toBe('-1.234,50');
    expect(formatTRNumber(999, { decimals: 0 })).toBe('999');
    expect(formatTRNumber(1000, { decimals: 0 })).toBe('1.000');
  });
  it('kayan nokta yuvarlaması doğru', () => {
    expect(formatTRNumber(1.005)).toBe('1,01');
    expect(formatTRNumber(-0.001)).toBe('0,00');
  });
  it('işaret ve kırpma', () => {
    expect(formatTRNumber(12.5, { sign: true })).toBe('+12,50');
    expect(formatTRNumber(12.5, { decimals: 2, minDecimals: 0 })).toBe('12,5');
    expect(formatTRNumber(12, { decimals: 2, minDecimals: 0 })).toBe('12');
  });
  it('para, yüzde, çarpan, kısa gösterim', () => {
    expect(formatMoney(1234.5, 'TRY')).toBe('₺1.234,50');
    expect(formatMoney(-50, 'USD')).toBe('-$50,00');
    expect(formatPercent(0.125)).toBe('%12,5');
    expect(formatPercent(-0.034, { sign: true })).toBe('-%3,4');
    expect(formatPercent(0.034, { sign: true })).toBe('+%3,4');
    expect(formatMultiple(8.456)).toBe('8,5x');
    expect(formatCompact(3_400_000_000)).toBe('3,4 Mr');
    expect(formatCompact(1_250_000)).toBe('1,25 Mn');
  });
  it('tarih', () => {
    expect(formatTRDate('2026-12-20')).toBe('20 Aralık 2026');
    expect(formatTRDateTime('2026-12-20T06:30:00Z')).toBe('20 Aralık 2026 09:30');
  });
  it('kullanıcı girişini çözer', () => {
    expect(parseTRNumber('1.234,56')).toBe(1234.56);
    expect(parseTRNumber('₺ 250')).toBe(250);
    expect(parseTRNumber('12,5')).toBe(12.5);
    expect(parseTRNumber('1,234.56')).toBeNull();
  });
});
