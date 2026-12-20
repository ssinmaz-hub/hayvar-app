/**
 * Açıklanabilir AI özet kartı.
 *
 * Sözleşme (her üretici için geçerli):
 *  1. Her madde `sourceIndex` ile bir kaynağa bağlanır; kaynaksız madde yayımlanmaz.
 *  2. Metin uyum denetiminden geçer; sorun varsa kart `complianceIssues` ile işaretlenir
 *     ve istemci kartı göstermez.
 *  3. Varsayımlar ve üretim zamanı kartta görünür; yatırım tavsiyesi sınırı sabittir.
 *
 * `rules-v1`: haber başlıklarını olduğu gibi, kaynaklarıyla sıralar (LLM yok).
 * TODO(ai): `llm` üreticisi backend'de Claude ile çalışacak. İstem kuralları:
 *   yalnızca verilen KAP/bilanço/makro metinlerinden özetle; her cümleye [kaynak no] ekle;
 *   tahmin, hedef fiyat, al/sat ifadesi kullanma. Yanıt bu dosyadaki tiple doğrulanır,
 *   `validateAiCard` geçmezse gösterilmez.
 */
import type { AiSummaryCard, NewsItem } from '../types';
import { checkCopy, DISCLAIMER_LONG } from '../compliance';

export function rulesSummaryCard(title: string, news: NewsItem[], now: string, max = 5): AiSummaryCard {
  const items = [...news].sort((a, b) => b.source.publishedAt.localeCompare(a.source.publishedAt)).slice(0, max);
  const card: AiSummaryCard = {
    id: `sum-${now}`,
    title,
    bullets: items.map((n, i) => ({ text: n.headline, sourceIndex: i })),
    sources: items.map((n) => n.source),
    generatedAt: now,
    generator: 'rules-v1',
    assumptions: ['Başlıklar kaynaktan aynen alınmıştır; yorum içermez.'],
    disclaimer: DISCLAIMER_LONG,
    complianceIssues: [],
  };
  return validateAiCard(card);
}

/** Her üreticinin çıktısını doğrular: kaynaksız madde ve uyumsuz metin işaretlenir. */
export function validateAiCard(card: AiSummaryCard): AiSummaryCard {
  const issues = card.bullets.flatMap((b) => checkCopy(b.text));
  for (const b of card.bullets) {
    if (!card.sources[b.sourceIndex]) issues.push({ code: 'no_source', message: 'Kaynaksız madde', match: b.text.slice(0, 40) });
  }
  return { ...card, complianceIssues: issues };
}

export const isPublishable = (c: AiSummaryCard) => c.complianceIssues.length === 0 && c.bullets.length > 0;
