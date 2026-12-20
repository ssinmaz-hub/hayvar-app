/**
 * Büyüme altyapısı: deep-link çözümleme, kampanya (UTM) yakalama, SEO/ASO veri şemaları,
 * anonim kıyaslama.
 */
import type { CorporateEvent, ISODateTime } from '../types';
import { DISCLAIMER_SHORT } from '../compliance';

// ------------------------------------------------------------------ deep-link & attribution
export interface Attribution {
  source?: string;        // youtube, instagram, web, x...
  medium?: string;        // video, reels, carousel, story, bio, organic
  campaign?: string;
  content?: string;       // video kimliği / gönderi kimliği
  term?: string;
  creator?: string;       // içerik üreticisi kodu (ref / creator)
  capturedAt: ISODateTime;
  landing: string;        // ilk açılan rota
}

export type DeepLinkRoute =
  | { screen: 'asset'; symbol: string }
  | { screen: 'verify'; symbol: string }
  | { screen: 'briefing'; kind: 'morning' | 'evening' }
  | { screen: 'dividends'; year?: number }
  | { screen: 'fund_compare'; codes: string[] }
  | { screen: 'home' };

const SOURCE_ALIASES: Record<string, string> = { yt: 'youtube', ig: 'instagram', insta: 'instagram', tw: 'x', twitter: 'x' };

/**
 * Hem uygulama şemasını (hayvar://asset/THYAO) hem web bağlantısını
 * (https://hayvar.app/a/THYAO?utm_source=yt) çözer.
 */
export function parseDeepLink(url: string, now: ISODateTime): { route: DeepLinkRoute; attribution: Attribution | null } {
  let u: URL;
  try { u = new URL(url); } catch { return { route: { screen: 'home' }, attribution: null }; }
  const isApp = u.protocol === 'hayvar:';
  const parts = (isApp ? `${u.host}${u.pathname}` : u.pathname).split('/').filter(Boolean).map(decodeURIComponent);
  const [head, arg] = parts;
  const sym = (s?: string) => (s ?? '').toUpperCase().replace(/[^A-Z0-9.]/g, '').slice(0, 12);

  let route: DeepLinkRoute = { screen: 'home' };
  switch (head) {
    case 'asset': case 'a': if (arg) route = { screen: 'asset', symbol: sym(arg) }; break;
    case 'verify': case 'v': if (arg) route = { screen: 'verify', symbol: sym(arg) }; break;
    case 'briefing': case 'b': route = { screen: 'briefing', kind: arg === 'evening' || arg === 'aksam' ? 'evening' : 'morning' }; break;
    case 'dividends': case 'temettu': route = { screen: 'dividends', year: arg && /^\d{4}$/.test(arg) ? Number(arg) : undefined }; break;
    case 'compare': case 'fon-karsilastir':
      route = { screen: 'fund_compare', codes: (u.searchParams.get('codes') ?? arg ?? '').split(',').map(sym).filter(Boolean).slice(0, 5) };
      break;
  }

  const p = u.searchParams;
  const get = (k: string) => p.get(k)?.trim().toLowerCase().slice(0, 64) || undefined;
  const raw = get('utm_source') ?? get('src');
  const attribution: Attribution | null =
    raw || get('utm_campaign') || get('ref') || get('creator')
      ? {
          source: raw ? SOURCE_ALIASES[raw] ?? raw : undefined,
          medium: get('utm_medium'),
          campaign: get('utm_campaign'),
          content: get('utm_content'),
          term: get('utm_term'),
          creator: get('ref') ?? get('creator'),
          capturedAt: now,
          landing: parts.join('/') || 'home',
        }
      : null;
  return { route, attribution };
}

/** İlk ve son dokunuşu saklar. İlk dokunuş 30 gün boyunca ezilmez. */
export function mergeAttribution(
  stored: { first?: Attribution; last?: Attribution },
  incoming: Attribution,
  firstTouchDays = 30,
) {
  const first = stored.first && Date.parse(incoming.capturedAt) - Date.parse(stored.first.capturedAt) < firstTouchDays * 86_400_000
    ? stored.first : incoming;
  return { first, last: incoming };
}

/** İçerik üreticisi için paylaşım bağlantısı üretir. */
export function buildShareLink(base: string, route: DeepLinkRoute, a: Partial<Attribution>): string {
  const path = {
    asset: (r: Extract<DeepLinkRoute, { screen: 'asset' }>) => `/a/${r.symbol}`,
    verify: (r: Extract<DeepLinkRoute, { screen: 'verify' }>) => `/v/${r.symbol}`,
  } as const;
  let p = '/';
  if (route.screen === 'asset') p = path.asset(route);
  else if (route.screen === 'verify') p = path.verify(route);
  else if (route.screen === 'briefing') p = `/b/${route.kind}`;
  else if (route.screen === 'dividends') p = `/temettu${route.year ? `/${route.year}` : ''}`;
  else if (route.screen === 'fund_compare') p = `/fon-karsilastir?codes=${route.codes.join(',')}`;
  const u = new URL(p, base);
  const set = (k: string, v?: string) => v && u.searchParams.set(k, v);
  set('utm_source', a.source); set('utm_medium', a.medium); set('utm_campaign', a.campaign);
  set('utm_content', a.content); set('ref', a.creator);
  return u.toString();
}

// ------------------------------------------------------------------ SEO / paylaşılabilir şemalar
export interface DividendCalendarRow {
  symbol: string;
  name: string;
  exDate: string;
  payDate?: string;
  grossPerShare?: number;
  currency?: string;
  yieldOnPrice?: number;
  sourceUrl: string;
}

/** Temettü takvimi sayfası için veri + schema.org/Event JSON-LD */
export function dividendCalendarSchema(year: number, events: CorporateEvent[], names: Map<string, string>, prices: Map<string, number>) {
  const rows: DividendCalendarRow[] = events
    .filter((e) => (e.type === 'dividend_ex' || e.type === 'dividend_pay') && e.date.startsWith(String(year)))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((e) => {
      const price = prices.get(e.instrumentId);
      return {
        symbol: e.instrumentId.split(':').pop()!,
        name: names.get(e.instrumentId) ?? e.instrumentId,
        exDate: e.date,
        grossPerShare: e.amountPerShare,
        currency: e.currency,
        yieldOnPrice: e.amountPerShare && price ? e.amountPerShare / price : undefined,
        sourceUrl: e.source.url,
      };
    });
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: `${year} Temettü Takvimi`,
    description: `${year} yılı temettü hak kullanım tarihleri. ${DISCLAIMER_SHORT}`,
    itemListElement: rows.map((r, i) => ({
      '@type': 'ListItem', position: i + 1,
      item: { '@type': 'Event', name: `${r.symbol} temettü hak kullanım`, startDate: r.exDate, url: r.sourceUrl },
    })),
  };
  return { rows, jsonLd };
}

export interface FundCompareRow {
  code: string;
  name: string;
  kind: string;
  expenseRatio?: number;
  return1y?: number;
  maxDrawdown3y?: number;
  withholdingNote: string;
  asOf: string;
}

export function fundComparisonSchema(rows: FundCompareRow[]) {
  return {
    rows,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Table',
      about: rows.map((r) => r.code).join(' vs '),
      description: `Fon karşılaştırması: ücret, getiri ve düşüş. ${DISCLAIMER_SHORT}`,
    },
  };
}

// ------------------------------------------------------------------ anonim kıyaslama
/**
 * Kullanıcının bir oranının (ör. hisse payı) topluluk dağılımındaki yüzdelik dilimi.
 * `distribution` sunucudan gelir; yalnızca oranları içerir, tutar içermez.
 * k-anonimlik: örneklem `minSample`'dan küçükse sonuç gösterilmez.
 */
export function percentileRank(value: number, distribution: number[], minSample = 50): number | null {
  if (distribution.length < minSample) return null;
  const below = distribution.filter((d) => d < value).length;
  const equal = distribution.filter((d) => d === value).length;
  return (below + equal / 2) / distribution.length;
}

export interface BenchmarkComparison {
  metric: string;
  yours: number;
  median: number;
  percentile: number | null;
}

export function compareToCommunity(mine: Record<string, number>, community: Record<string, number[]>, minSample = 50): BenchmarkComparison[] {
  return Object.entries(mine).map(([metric, yours]) => {
    const dist = [...(community[metric] ?? [])].sort((a, b) => a - b);
    const median = dist.length ? dist[Math.floor(dist.length / 2)]! : NaN;
    return { metric, yours, median, percentile: percentileRank(yours, dist, minSample) };
  });
}
