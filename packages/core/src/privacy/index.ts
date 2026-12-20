/**
 * Gizlilik yardımcıları: tutar maskeleme ve kişisel veri (PII) sızdırmayan loglama.
 */
import type { Currency } from '../types';
import { CURRENCY_SYMBOL, formatMoney } from '../format';

export type MaskMode =
  | 'hidden'    // "₺•••••"  hiçbir bilgi vermez
  | 'bucket'    // "₺100 B – 250 B"  büyüklük aralığı (anonim kıyaslama için)
  | 'none';     // maskesiz

const BUCKETS = [0, 10e3, 25e3, 50e3, 100e3, 250e3, 500e3, 1e6, 2.5e6, 5e6, 10e6, 25e6, 50e6, 100e6];

function bucketLabel(n: number): string {
  if (n >= 1e6) return `${n / 1e6} Mn`.replace('.', ',');
  if (n >= 1e3) return `${n / 1e3} B`;
  return `${n}`;
}

export function maskAmount(value: number, currency: Currency, mode: MaskMode = 'hidden'): string {
  const sym = CURRENCY_SYMBOL[currency];
  if (mode === 'none') return formatMoney(value, currency);
  if (mode === 'hidden') return `${sym}•••••`;
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  for (let i = BUCKETS.length - 1; i >= 0; i--) {
    const lo = BUCKETS[i]!;
    if (abs >= lo) {
      const hi = BUCKETS[i + 1];
      return hi === undefined ? `${sign}${sym}${bucketLabel(lo)}+` : `${sign}${sym}${bucketLabel(lo)} – ${bucketLabel(hi)}`;
    }
  }
  return `${sym}0`;
}

// ------------------------------------------------------------------ loglama
const PATTERNS: [RegExp, string][] = [
  [/\bTR\d{2}[ ]?(\d{4}[ ]?){5}\d{2}\b/gi, '[IBAN]'],
  [/[\w.+-]+@[\w-]+\.[\w.]+/g, '[EPOSTA]'],
  [/(\+90|0)?[ ]?5\d{2}[ ]?\d{3}[ ]?\d{2}[ ]?\d{2}\b/g, '[TELEFON]'],
  [/\b[1-9]\d{10}\b/g, '[TCKN]'],
  [/\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, '[KART]'],
  // para tutarları: ₺1.234,56  $12,000.50  1.234,56 TL
  [/[₺$€]\s?-?[\d.,]+|-?\d[\d.,]*\s?(TL|TRY|USD|EUR)\b/gi, '[TUTAR]'],
];

/** Metindeki kişisel verileri ve tutarları maskeler. */
export function redact(text: string): string {
  return PATTERNS.reduce((t, [re, rep]) => t.replace(re, rep), text);
}

/** Bu alan adları değerleriyle birlikte asla loglanmaz. */
const SENSITIVE_KEYS = /amount|balance|value|cost|price|quantity|pnl|networth|net_worth|iban|tckn|email|phone|token|password|secret/i;

export function redactObject(obj: unknown, depth = 0): unknown {
  if (depth > 6) return '[DERİN]';
  if (typeof obj === 'string') return redact(obj);
  if (Array.isArray(obj)) return obj.map((v) => redactObject(v, depth + 1));
  if (obj && typeof obj === 'object') {
    return Object.fromEntries(
      Object.entries(obj as Record<string, unknown>).map(([k, v]) =>
        [k, SENSITIVE_KEYS.test(k) ? '[GİZLİ]' : redactObject(v, depth + 1)]),
    );
  }
  return obj;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogSink = (level: LogLevel, message: string, context?: unknown) => void;

/** Uygulamadaki tek loglama noktası: her şey `redact`'ten geçer. */
export function createSafeLogger(sink: LogSink) {
  const log = (level: LogLevel) => (message: string, context?: unknown) =>
    sink(level, redact(message), context === undefined ? undefined : redactObject(context));
  return { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
}
