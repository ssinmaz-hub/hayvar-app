/**
 * Sembol dizini: kod <-> ad eşlemesi ve arama (işlem formunda otomatik tamamlama).
 *
 * Veri `fixtures/instruments.json` (backend `python -m app.cli directory` ile üretilir):
 * ABD hisse ve ETF'leri (Nasdaq Trader) ve BIST başlangıç listesi. Fiyat içermez.
 * Arama Türkçe karakterlere duyarsızdır ("turk hava" -> "Türk Hava Yollari").
 */
import type { AssetClass, Currency } from '../types';

export interface DirectoryEntry {
  market: 'US' | 'BIST';
  symbol: string;
  name: string;
  kind: 'stock' | 'etf';
}

export interface DirectoryData {
  generated: string;
  sources: string[];
  items: [string, string, string, string][];
}

const FOLD: Record<string, string> = { ı: 'i', İ: 'i', I: 'i', ş: 's', Ş: 's', ğ: 'g', Ğ: 'g', ü: 'u', Ü: 'u', ö: 'o', Ö: 'o', ç: 'c', Ç: 'c', â: 'a', î: 'i', û: 'u' };

/** Küçük harf, Türkçe karakterler sadeleşmiş, noktalama boşluk. "&" korunur (S&P). */
export function fold(s: string): string {
  return s.replace(/[ıİIşŞğĞüÜöÖçÇâîû]/g, (c) => FOLD[c] ?? c).toLowerCase()
    .replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export interface InstrumentDirectory {
  readonly size: number;
  readonly generated: string;
  /** mode "symbol": kod eşleşmesi önce (kod alanı); "name": ad eşleşmesi önce (ad alanı). */
  search(query: string, limit?: number, mode?: 'symbol' | 'name'): DirectoryEntry[];
  /** Kod tam eşleşmesi; aynı kod iki pazarda varsa ikisi de döner. */
  bySymbol(symbol: string): DirectoryEntry[];
}

/**
 * Eşit puanda öne alınan, yaygın tutulan kodlar (yalnızca sıralama; öneri veya seçim değildir).
 * Kesin hacim verisi bağlandığında hacme göre sıralamayla değiştirilecek.
 */
const POPULAR = new Set([
  'SPY', 'VOO', 'IVV', 'QQQ', 'VTI', 'TQQQ', 'SQQQ', 'UPRO', 'SPXL', 'SOXL', 'SOXX', 'SMH', 'USD', 'QLD', 'SSO',
  'TLT', 'GLD', 'SLV', 'IAU', 'SCHD', 'VYM', 'DIA', 'IWM', 'ARKK', 'VT', 'VEA', 'VWO', 'BND', 'XLK', 'XLF', 'XLE',
  'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'GOOG', 'META', 'TSLA', 'BRK.B', 'AVGO', 'AMD', 'NFLX', 'TSM', 'PLTR',
]);

export function createDirectory(data: DirectoryData): InstrumentDirectory {
  const entries: DirectoryEntry[] = data.items.map(([m, symbol, name, k]) => ({
    market: m === 'BIST' ? 'BIST' : 'US', symbol, name, kind: k === 'e' ? 'etf' : 'stock',
  }));
  let folded: string[] | null = null;   // ilk aramada hazırlanır
  const bySym = new Map<string, DirectoryEntry[]>();
  for (const e of entries) bySym.set(e.symbol, [...(bySym.get(e.symbol) ?? []), e]);

  return {
    size: entries.length,
    generated: data.generated,
    bySymbol: (s) => bySym.get(s.trim().toUpperCase().replace(/\.IS$/, '')) ?? [],
    search(query, limit = 8, mode = 'symbol') {
      const q = fold(query);
      if (!q) return [];
      folded ??= entries.map((e) => fold(e.name));
      const qs = q.replace(/ /g, '');
      const words = q.split(' ');
      // katmanlar: kod (0-19) ve ad (20-39); ad modunda ad katmanı öne alınır
      const SYM = mode === 'name' ? 40 : 0, NAME = mode === 'name' ? 0 : 20;
      const scored: { e: DirectoryEntry; r: number }[] = [];
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i]!;
        const sym = e.symbol.toLowerCase().replace('.', '');
        const name = folded[i]!;
        let r = -1;
        if (sym === qs) r = 0;                                         // tam kod her modda ilk
        else if (sym.startsWith(qs)) r = SYM + 5;
        else if (name.startsWith(q)) r = NAME + 10;
        else if (name.includes(` ${q}`)) r = NAME + 12;                // kelimeler yan yana
        else if (words.every((w) => name.split(' ').some((nw) => nw.startsWith(w)))) r = NAME + 14;
        else if (q.length >= 3 && name.includes(q)) r = NAME + 16;
        if (r < 0) continue;
        if (r > 0 && e.market === 'BIST') r -= 3;                      // Türkiye odaklı: BIST öne
        if (r > 0 && POPULAR.has(e.symbol)) r -= 3;
        scored.push({ e, r });
      }
      // eşit puanda: kod eşleşmesinde kısa kod, ad eşleşmesinde kısa (daha genel) ad önce
      scored.sort((a, b) => a.r - b.r
        || (a.e.symbol.length - b.e.symbol.length) * (mode === 'name' ? 0 : 1)
        || a.e.name.length - b.e.name.length
        || a.e.symbol.localeCompare(b.e.symbol));
      return scored.slice(0, limit).map((x) => x.e);
    },
  };
}

/** Dizin kaydından portföy varlık bilgisi. */
export function entryInstrument(e: DirectoryEntry): { symbol: string; name: string; assetClass: AssetClass; currency: Currency } {
  const assetClass: AssetClass = e.market === 'BIST' ? 'bist_equity' : e.kind === 'etf' ? 'us_etf' : 'us_equity';
  return { symbol: e.symbol, name: e.name, assetClass, currency: e.market === 'BIST' ? 'TRY' : 'USD' };
}

export function entryLabel(e: DirectoryEntry): string {
  return `${e.market === 'BIST' ? 'BIST' : 'ABD'} · ${e.kind === 'etf' ? 'ETF' : 'Hisse'}`;
}
