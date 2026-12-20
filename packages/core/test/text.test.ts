import { describe, expect, it } from 'vitest';
import { cp1254Decode, decodeText, utf8DecodeStrict, utf8Encode } from '../src';

describe('metin kodlama', () => {
  const s = 'İşlem Tarihi;Ğğ Üü Şş Iı Öö Çç ₺ € 😀';
  it('UTF-8 gidiş-dönüş Node ile aynı', () => {
    const b = utf8Encode(s);
    expect(Buffer.from(b).equals(Buffer.from(s, 'utf8'))).toBe(true);
    expect(utf8DecodeStrict(b)).toBe(s);
  });
  it('geçersiz UTF-8 reddedilir', () => {
    expect(utf8DecodeStrict(Uint8Array.from([0xdd, 0x73]))).toBeNull();     // cp1254 "İs"
    expect(utf8DecodeStrict(Uint8Array.from([0xe2, 0x82]))).toBeNull();     // yarım karakter
    expect(utf8DecodeStrict(Uint8Array.from([0xc0, 0x80]))).toBeNull();     // aşırı uzun kodlama
  });
  it('Windows-1254 dosya tanınır', () => {
    const bytes = Uint8Array.from([0xdd, 0xfe, 0x6c, 0x65, 0x6d, 0x3b, 0xd0, 0xfd, 0xfe, 0x80]); // İşlem;Ğış€
    expect(cp1254Decode(bytes)).toBe('İşlem;Ğış€');
    expect(decodeText(bytes)).toEqual({ text: 'İşlem;Ğış€', encoding: 'windows-1254' });
    expect(decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8Encode('Döviz')]))).toEqual({ text: 'Döviz', encoding: 'utf-8' });
  });
});
