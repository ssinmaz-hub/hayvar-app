/**
 * Alarm değerlendirme. Saf fonksiyon: kuralları ve o anki durumu alır, çalan alarmları döndürür.
 * Zamanlayıcı (sunucu veya arka plan görevi) bunu periyodik çağırır ve `lastFiredAt`'i kaydeder.
 *
 * Plan limitleri (kaç alarm kurulabilir) backend'deki plan/özellik sisteminden gelir;
 * `ALERT_FEATURE_KEY` her alarm türünün hangi özelliğe bağlı olduğunu söyler.
 */
import type { AlertEvent, AlertKind, AlertRule, CorporateEvent, ISODate, PortfolioSummary, PricePoint, Quote } from '../types';
import { ASSET_CLASS_LABEL } from '../types';
import { formatPercent, formatTRDate, formatTRNumber } from '../format';
import { maxDrawdown, weightDrift } from '../calc';
import { assertCompliant } from '../compliance';

/** Backend `features` tablosundaki anahtarlar */
export const ALERT_FEATURE_KEY: Record<AlertKind, string> = {
  price_above: 'alert_price',
  price_below: 'alert_price',
  pct_move: 'alert_percent',
  earnings_date: 'alert_earnings',
  dividend_date: 'alert_earnings',
  weight_drift: 'alert_drift',
  fx_threshold: 'alert_macro',
  rate_threshold: 'alert_macro',
  max_drawdown: 'alert_drawdown',
};

export interface AlertContext {
  now: string;                                   // ISO zaman
  quotes: Map<string, Quote>;
  names: Map<string, string>;                    // instrumentId -> görünen ad
  fx: Record<string, number>;                    // "USDTRY" -> 41,2
  rates: Record<string, number>;                 // "TCMB_POLICY" -> 0,38
  events: CorporateEvent[];
  summary?: PortfolioSummary;
  history?: Map<string, PricePoint[]>;           // drawdown için
}

function canFire(rule: AlertRule, now: string): boolean {
  if (!rule.enabled) return false;
  if (!rule.lastFiredAt) return true;
  if (rule.repeat === undefined || rule.repeat === 'once') return false;
  return Date.parse(now) - Date.parse(rule.lastFiredAt) >= rule.repeat.cooldownHours * 3600_000;
}

function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86_400_000);
}

const px = (n: number) => formatTRNumber(n, { decimals: 2 });

export function evaluateAlerts(rules: AlertRule[], ctx: AlertContext): AlertEvent[] {
  const out: AlertEvent[] = [];
  const name = (id: string) => ctx.names.get(id) ?? id;

  for (const r of rules) {
    if (!canFire(r, ctx.now)) continue;
    let ev: Omit<AlertEvent, 'ruleId' | 'kind' | 'target' | 'firedAt' | 'threshold'> | null = null;

    switch (r.kind) {
      case 'price_above':
      case 'price_below': {
        const q = ctx.quotes.get(r.target);
        if (!q) break;
        const hit = r.kind === 'price_above' ? q.price >= r.threshold : q.price <= r.threshold;
        if (hit) ev = {
          title: `${name(r.target)} ${px(r.threshold)} seviyesinin ${r.kind === 'price_above' ? 'üstünde' : 'altında'}`,
          body: `Son fiyat ${px(q.price)} (${q.source}, ${formatTRDate(q.asOf)}).`,
          observed: q.price, severity: 'info',
        };
        break;
      }
      case 'pct_move': {
        const q = ctx.quotes.get(r.target);
        if (!q?.prevClose) break;
        const chg = q.price / q.prevClose - 1;
        if (Math.abs(chg) >= r.threshold) ev = {
          title: `${name(r.target)} günlük ${formatPercent(chg, { sign: true })}`,
          body: `Önceki kapanış ${px(q.prevClose)}, son ${px(q.price)}. Eşik ${formatPercent(r.threshold)}.`,
          observed: chg, severity: Math.abs(chg) >= 2 * r.threshold ? 'warning' : 'info',
        };
        break;
      }
      case 'earnings_date':
      case 'dividend_date': {
        const types = r.kind === 'earnings_date' ? ['earnings'] : ['dividend_ex', 'dividend_pay', 'coupon_pay'];
        const upcoming = ctx.events
          .filter((e) => e.instrumentId === r.target && types.includes(e.type))
          .map((e) => ({ e, days: daysBetween(ctx.now, e.date) }))
          .filter((x) => x.days >= 0 && x.days <= r.threshold)
          .sort((a, b) => a.days - b.days)[0];
        if (upcoming) {
          const label = { earnings: 'Bilanço açıklaması', dividend_ex: 'Temettü hak kullanım', dividend_pay: 'Temettü ödemesi',
            coupon_pay: 'Kupon ödemesi', general_assembly: 'Genel kurul' }[upcoming.e.type];
          ev = {
            title: `${name(r.target)}: ${label} ${upcoming.days === 0 ? 'bugün' : `${upcoming.days} gün sonra`}`,
            body: `Tarih ${formatTRDate(upcoming.e.date)}. Kaynak: ${upcoming.e.source.publisher}.`,
            observed: upcoming.days, severity: 'info',
          };
        }
        break;
      }
      case 'weight_drift': {
        if (!ctx.summary || r.targetWeight === undefined) break;
        const [d] = weightDrift(ctx.summary, { [r.target]: r.targetWeight });
        if (!d || Math.abs(d.drift) < r.threshold) break;
        const label = ASSET_CLASS_LABEL[r.target as keyof typeof ASSET_CLASS_LABEL] ?? name(r.target);
        ev = {
          title: `${label} ağırlığı hedeften ${formatTRNumber(Math.abs(d.drift) * 100, { decimals: 1 })} puan ${d.drift > 0 ? 'fazla' : 'az'}`,
          body: `Mevcut ${formatPercent(d.actual)}, hedef ${formatPercent(d.target)}.`,
          observed: d.drift, severity: Math.abs(d.drift) >= 2 * r.threshold ? 'warning' : 'info',
        };
        break;
      }
      case 'fx_threshold':
      case 'rate_threshold': {
        const v = r.kind === 'fx_threshold' ? ctx.fx[r.target] : ctx.rates[r.target];
        if (v === undefined) break;
        const dir = r.direction ?? 'above';
        if (dir === 'above' ? v >= r.threshold : v <= r.threshold) {
          const show = (n: number) => (r.kind === 'fx_threshold' ? formatTRNumber(n, { decimals: 4 }) : formatPercent(n, { decimals: 2 }));
          ev = {
            title: `${r.target} ${show(r.threshold)} ${dir === 'above' ? 'üstünde' : 'altında'}`,
            body: `Güncel değer ${show(v)}.`,
            observed: v, severity: 'info',
          };
        }
        break;
      }
      case 'max_drawdown': {
        const series = ctx.history?.get(r.target);
        if (!series?.length) break;
        const dd = maxDrawdown(series);
        if (-dd.currentDrawdown >= r.threshold) ev = {
          title: `${name(r.target)} zirveden ${formatPercent(-dd.currentDrawdown)} aşağıda`,
          body: `Eşik ${formatPercent(r.threshold)}. Dönemdeki en büyük düşüş ${formatPercent(dd.maxDrawdown)}.`,
          observed: dd.currentDrawdown, severity: -dd.currentDrawdown >= 1.5 * r.threshold ? 'critical' : 'warning',
        };
        break;
      }
    }

    if (ev) {
      assertCompliant(ev.title, ev.body);
      out.push({ ...ev, ruleId: r.id, kind: r.kind, target: r.target, firedAt: ctx.now, threshold: r.threshold });
    }
  }
  return out;
}

/** Kullanıcı yeni alarm ekleyebilir mi? limit: backend'den (null = sınırsız, 0 = kapalı) */
export function canAddAlert(kind: AlertKind, existing: AlertRule[], limit: number | null): boolean {
  if (limit === null) return true;
  const key = ALERT_FEATURE_KEY[kind];
  const used = existing.filter((r) => ALERT_FEATURE_KEY[r.kind] === key).length;
  return used < limit;
}
