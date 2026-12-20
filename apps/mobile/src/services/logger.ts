/**
 * Uygulamanın tek loglama noktası. Her mesaj ve bağlam PII/tutar süzgecinden geçer.
 * Üretimde yalnızca uyarı ve hatalar gönderilir.
 * TODO(gözlem): Sentry vb. bir hata izleme servisi bağlanırsa sink buraya eklenir.
 */
import { createSafeLogger } from '@hayvar/core';

export const log = createSafeLogger((level, message, context) => {
  if (!__DEV__ && (level === 'debug' || level === 'info')) return;
  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  fn(`[hayvar] ${message}`, context ?? '');
});
