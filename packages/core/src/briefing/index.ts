/**
 * Sabah/akşam brifingi: ~2 dakikada okunan piyasa + portföy özeti.
 * Her satır veriye dayanır; kaynaklar ve veri zamanı karta eklenir. Tutarlar varsayılan olarak
 * maskelenir (brifing ekran görüntüsü paylaşılabilir).
 */
import type { AlertEvent, Briefing, BriefingSection, CorporateEvent, NewsItem, PortfolioSummary, Quote, SourceRef } from '../types';
import { formatPercent, formatTRDate, formatTRNumber } from '../format';
import { maskAmount, type MaskMode } from '../privacy';
import { assertCompliant, DISCLAIMER_SHORT } from '../compliance';

export interface MarketIndicator {
  key: string;          // "XU100", "USDTRY", "XAUTRY_GRAM", "SPX"
  label: string;
  value: number;
  changePct?: number;
  decimals?: number;
  asOf: string;
  source: string;
}

export interface BriefingInput {
  kind: 'morning' | 'evening';
  now: string;
  indicators: MarketIndicator[];
  summary?: PortfolioSummary;
  previousNetWorth?: number;     // aynı para biriminde, günlük değişim için
  quotes?: Quote[];
  names?: Map<string, string>;
  events?: CorporateEvent[];
  news?: NewsItem[];
  alerts?: AlertEvent[];
  mask?: MaskMode;               // varsayılan 'hidden'
  maxNews?: number;
}

const WORDS_PER_MINUTE = 180; // Türkçe ortalama okuma hızı (muhafazakâr)

export function buildBriefing(input: BriefingInput): Briefing {
  const mask = input.mask ?? 'hidden';
  const sections: BriefingSection[] = [];
  const sources: SourceRef[] = [];

  sections.push({
    id: 'market', title: 'Piyasa',
    lines: input.indicators.map((i) =>
      `${i.label}: ${formatTRNumber(i.value, { decimals: i.decimals ?? 2 })}` +
      (i.changePct !== undefined ? ` (${formatPercent(i.changePct, { sign: true })})` : '')),
  });

  if (input.summary) {
    const s = input.summary;
    const lines = [`Net değer: ${maskAmount(s.netWorth, s.currency, mask)}`];
    if (input.previousNetWorth && input.previousNetWorth > 0)
      lines.push(`Günlük değişim: ${formatPercent(s.netWorth / input.previousNetWorth - 1, { sign: true })}`);
    const top = s.allocation.slice(0, 3).map((a) => `${a.label} ${formatPercent(a.weight)}`).join(', ');
    if (top) lines.push(`Dağılım: ${top}`);
    if (input.quotes && input.names) {
      const held = new Set(s.holdings.map((h) => h.instrument.id));
      const movers = input.quotes
        .filter((q) => held.has(q.instrumentId) && q.prevClose)
        .map((q) => ({ id: q.instrumentId, chg: q.price / q.prevClose! - 1 }))
        .sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg))
        .slice(0, 3);
      if (movers.length) lines.push(`En çok hareket edenler: ${movers.map((m) => `${input.names!.get(m.id) ?? m.id} ${formatPercent(m.chg, { sign: true })}`).join(', ')}`);
    }
    if (s.warnings.length) lines.push(`Not: ${s.warnings.slice(0, 2).join('; ')}`);
    sections.push({ id: 'portfolio', title: 'Portföyünüz', lines });
  }

  const soon = (input.events ?? [])
    .filter((e) => e.date >= input.now.slice(0, 10))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 4);
  if (soon.length) {
    const label = { earnings: 'bilanço', dividend_ex: 'temettü hak kullanım', dividend_pay: 'temettü ödeme',
      coupon_pay: 'kupon ödeme', general_assembly: 'genel kurul' };
    sections.push({ id: 'calendar', title: 'Takvim',
      lines: soon.map((e) => `${formatTRDate(e.date)}: ${input.names?.get(e.instrumentId) ?? e.instrumentId} ${label[e.type]}`) });
    sources.push(...soon.map((e) => e.source));
  }

  const news = (input.news ?? []).slice(0, input.maxNews ?? 4);
  if (news.length) {
    sections.push({ id: 'news', title: 'Öne çıkanlar', lines: news.map((n) => `${n.headline} (${n.source.publisher})`) });
    sources.push(...news.map((n) => n.source));
  }

  if (input.alerts?.length) sections.push({ id: 'alerts', title: 'Alarmlar', lines: input.alerts.map((a) => a.title) });

  const allText = sections.flatMap((s) => [s.title, ...s.lines]).join(' ');
  assertCompliant(allText);
  const words = allText.split(/\s+/).filter(Boolean).length;
  const dataAsOf = [...input.indicators.map((i) => i.asOf), input.summary?.asOf].filter(Boolean).sort()[0] ?? input.now;

  return {
    kind: input.kind,
    generatedAt: input.now,
    dataAsOf: dataAsOf as string,
    readingSeconds: Math.max(15, Math.round((words / WORDS_PER_MINUTE) * 60)),
    sections,
    sources: dedupeSources(sources),
    disclaimer: DISCLAIMER_SHORT,
  };
}

function dedupeSources(list: SourceRef[]): SourceRef[] {
  const seen = new Set<string>();
  return list.filter((s) => (seen.has(s.url) ? false : (seen.add(s.url), true)));
}
export * from './aiSummary';
