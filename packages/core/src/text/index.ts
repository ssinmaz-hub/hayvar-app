/**
 * Metin kodlama yardımcıları. Motorun TextEncoder/TextDecoder desteğine bağlı değildir
 * (Hermes'te sürüme göre eksik olabilir).
 */

export function utf8Encode(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

/** Geçerli UTF-8 değilse null döner (kodlama tespiti için). */
export function utf8DecodeStrict(b: Uint8Array): string | null {
  let out = '';
  for (let i = 0; i < b.length;) {
    const x = b[i]!;
    let cp: number, n: number;
    if (x < 0x80) { cp = x; n = 0; }
    else if (x >= 0xc2 && x < 0xe0) { cp = x & 31; n = 1; }
    else if (x >= 0xe0 && x < 0xf0) { cp = x & 15; n = 2; }
    else if (x >= 0xf0 && x < 0xf5) { cp = x & 7; n = 3; }
    else return null;
    if (n && i + n >= b.length) return null;  // yarım kalmış çok baytlı karakter
    for (let k = 1; k <= n; k++) {
      const y = b[i + k];
      if (y === undefined || (y & 0xc0) !== 0x80) return null;
      cp = (cp << 6) | (y & 63);
    }
    if ((n === 2 && cp < 0x800) || (n === 3 && (cp < 0x10000 || cp > 0x10ffff)) || (cp >= 0xd800 && cp <= 0xdfff)) return null;
    out += String.fromCodePoint(cp);
    i += n + 1;
  }
  return out;
}

// Windows-1254 (Türkçe): 0x80-0x9F özel tablo, 0xA0-0xFF Latin-1 ile aynı, 6 Türkçe harf farklı.
const CP1254_80 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008d\u008e\u008f\u0090‘’“”•–—˜™š›œ\u009d\u009eŸ';
const CP1254_TR: Record<number, string> = { 0xd0: 'Ğ', 0xdd: 'İ', 0xde: 'Ş', 0xf0: 'ğ', 0xfd: 'ı', 0xfe: 'ş' };

export function cp1254Decode(b: Uint8Array): string {
  let out = '';
  for (const x of b) {
    if (x < 0x80) out += String.fromCharCode(x);
    else if (x < 0xa0) out += CP1254_80[x - 0x80];
    else out += CP1254_TR[x] ?? String.fromCharCode(x);
  }
  return out;
}

/** Dosya baytlarını metne çevirir: UTF-8 (BOM'lu/BOM'suz) veya Windows-1254. */
export function decodeText(b: Uint8Array): { text: string; encoding: 'utf-8' | 'windows-1254' } {
  const body = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b;
  const u = utf8DecodeStrict(body);
  return u !== null ? { text: u, encoding: 'utf-8' } : { text: cp1254Decode(body), encoding: 'windows-1254' };
}
