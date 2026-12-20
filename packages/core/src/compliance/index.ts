/**
 * Uyum ve itibar koruması: getiri vaadi içeren metinleri yakalar, uyarı metinlerini tek
 * yerde tutar. Bildirim, kart, AI özeti ve paylaşım metinleri yayımlanmadan önce
 * `checkCopy`'den geçer; sorun varsa yayımlanmaz.
 */
import type { ComplianceIssue, ISODateTime } from '../types';
import { formatTRDateTime } from '../format';

export const DISCLAIMER_SHORT = 'Yatırım tavsiyesi değildir.';
export const DISCLAIMER_LONG =
  'Bu içerik yalnızca bilgilendirme amaçlıdır; yatırım danışmanlığı veya tavsiyesi değildir. ' +
  'Yatırım danışmanlığı hizmeti, yetkili kuruluşlarla yapılacak sözleşme çerçevesinde sunulur. ' +
  'Geçmiş performans gelecek sonuçların göstergesi değildir.';
export const TAX_DISCLAIMER = 'Vergi bilgileri genel bilgilendirmedir; kesin bilgi için mali müşavirinize danışın.';
export const DATA_DELAY_NOTE = 'Fiyatlar gecikmeli olabilir.';

/** Asla kullanılmayacak ifadeler. Türkçe karakter ve ek varyasyonlarını kapsayacak biçimde. */
const RULES: { code: string; re: RegExp; message: string }[] = [
  { code: 'guarantee', re: /garanti(li)?\s*(getiri|kazan[çc]|kâr|kar)/iu, message: 'Getiri garantisi ima edilemez.' },
  { code: 'certain', re: /(kesin|kes[ıi]n)\s*(kazan[çc]|kâr|kar|getiri|yükseli[şs])/iu, message: 'Kesinlik bildiren ifade kullanılamaz.' },
  { code: 'riskless', re: /risks[iı]z|s[ıi]f[ıi]r\s*risk/iu, message: 'Risksiz ifadesi kullanılamaz.' },
  { code: 'promise_pct', re: /%\s?\d+[\d,.]*\s*(kazand[ıi]r|getiri\s*sa[ğg]la|kazan[ıi]rs[ıi]n)/iu, message: 'Belirli getiri vaadi içeremez.' },
  { code: 'promise_pct2', re: /\d+\s*(kat|x)\s*(kazan|yap|getir)/iu, message: 'Kat getiri vaadi içeremez.' },
  { code: 'fomo', re: /ka[çc][ıi]rma(y[ıi]n)?|son\s*f[ıi]rsat|hemen\s*al|u[çc]acak|roket/iu, message: 'Aciliyet/heyecan yaratan ifade kullanılamaz.' },
  { code: 'directive', re: /\b(al[ıi]n[ıi]z|sat[ıi]n[ıi]z|almal[ıi]s[ıi]n[ıi]z|satmal[ıi]s[ıi]n[ıi]z|g[üu][çc]l[üu]\s*al|al\s*sinyali|sat\s*sinyali)\b/iu, message: 'Al/sat yönlendirmesi yapılamaz.' },
  {
    code: 'valuation_call',
    re: /(?<![\p{L}\p{N}])(ucuz|pahal[ıi]|hedef\s*fiyat|(y[üu]kseli[şs]|getiri|art[ıi][şs])\s*potansiyel|[iİı]skontolu\s*[iİı][şs]lem|de[ğg]erinin\s*alt[ıi]nda\s*(f[ıi]rsat|al))/iu,
    message: 'Model değeri ucuz/pahalı, hedef fiyat veya potansiyel olarak sunulamaz.',
  },
  { code: 'rich', re: /zengin\s*ol|para\s*bas|pasif\s*gelir\s*garantisi/iu, message: 'Zenginlik vaadi içeremez.' },
];

/**
 * Kaynaklı üçüncü taraf analist bölümünde izin verilen kurallar: "fiyat beklentisi/hedef fiyat"
 * ifadesi yalnızca kaynağı ve tarihi yazılı analist özetinde geçebilir. Getiri vaadi, aciliyet
 * ve yönlendirme kuralları orada da geçerlidir.
 */
export const ANALYST_SECTION_ALLOWED = ['valuation_call'] as const;

export function checkCopy(text: string, opts: { allow?: readonly string[] } = {}): ComplianceIssue[] {
  const issues: ComplianceIssue[] = [];
  for (const r of RULES) {
    if (opts.allow?.includes(r.code)) continue;
    const m = text.match(r.re);
    if (m) issues.push({ code: r.code, message: r.message, match: m[0] });
  }
  return issues;
}

export function isCompliant(text: string): boolean {
  return checkCopy(text).length === 0;
}

export class ComplianceError extends Error {
  constructor(public issues: ComplianceIssue[]) {
    super(`Metin uyum denetiminden geçmedi: ${issues.map((i) => i.match).join(', ')}`);
  }
}

/** Denetimden geçmeyen metni fırlatır; bildirim ve paylaşım akışlarında kullanılır. */
export function assertCompliant(...texts: string[]): void {
  const issues = texts.flatMap((t) => checkCopy(t));
  if (issues.length) throw new ComplianceError(issues);
}

/** Ekran görüntüsü / paylaşım altbilgisi: tarih damgası + uyarı. */
export function stampFooter(asOf: ISODateTime, extra: string[] = []): string {
  return [`Veri zamanı: ${formatTRDateTime(asOf)}`, ...extra, DISCLAIMER_SHORT].join(' · ');
}
