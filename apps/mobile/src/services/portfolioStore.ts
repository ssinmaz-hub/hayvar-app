/**
 * Portföyün cihazda şifreli saklanması.
 *
 *  - 256 bit AES anahtarı cihazın güvenli deposunda (iOS Keychain / Android Keystore),
 *    yalnızca bu cihazda ve cihaz kilidi açıkken okunabilir; yedeğe taşınmaz.
 *  - Portföy JSON'u AES-GCM ile şifrelenip uygulama belgeler klasörüne yazılır. GCM etiketi
 *    dosya değiştirilirse çözmeyi başarısız kılar.
 *  - Yazma iki aşamalı: önce geçici dosya, sonra yer değiştirme. Yazma yarıda kesilirse
 *    açılışta geçici dosyadan kurtarılır.
 *  - Web'de (önizleme) depo yoktur; veriler yalnızca bellekte tutulur.
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { aesDecryptAsync, aesEncryptAsync, AESEncryptionKey, AESKeySize, AESSealedData } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { utf8DecodeStrict, utf8Encode, type Portfolio } from '@hayvar/core';
import { log } from './logger';

const KEY_NAME = 'portfolio.aes.v1';
const FILE_NAME = 'portfolio.v1.enc';
const TMP_NAME = 'portfolio.v1.enc.tmp';
const AAD = utf8Encode('hayvar-portfolio-v1');
const SS_OPTS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export interface StoredPortfolio {
  version: 1;
  savedAt: string;
  portfolio: Portfolio;
}

export const storageAvailable = Platform.OS !== 'web';
let memory: StoredPortfolio | null = null;

async function getKey(create: boolean): Promise<AESEncryptionKey | null> {
  const hex = await SecureStore.getItemAsync(KEY_NAME, SS_OPTS);
  if (hex) return AESEncryptionKey.import(hex, 'hex');
  if (!create) return null;
  const key = await AESEncryptionKey.generate(AESKeySize.AES256);
  await SecureStore.setItemAsync(KEY_NAME, await key.encoded('hex'), SS_OPTS);
  return key;
}

const file = (name: string) => new File(Paths.document, name);

export async function savePortfolio(portfolio: Portfolio): Promise<void> {
  const record: StoredPortfolio = { version: 1, savedAt: new Date().toISOString(), portfolio };
  if (!storageAvailable) { memory = record; return; }
  const key = (await getKey(true))!;
  const sealed = await aesEncryptAsync(utf8Encode(JSON.stringify(record)), key, { additionalData: AAD });
  const bytes = await sealed.combined('bytes');
  const tmp = file(TMP_NAME);
  await tmp.write(bytes);
  const main = file(FILE_NAME);
  if (main.exists) main.delete();
  tmp.moveSync(main);
}

async function decrypt(f: File, key: AESEncryptionKey): Promise<StoredPortfolio> {
  const sealed = AESSealedData.fromCombined(await f.bytes());
  const plain = await aesDecryptAsync(sealed, key, { additionalData: AAD });
  const text = utf8DecodeStrict(plain);
  if (text === null) throw new Error('bozuk metin');
  const rec = JSON.parse(text) as StoredPortfolio;
  if (rec.version !== 1 || !rec.portfolio?.transactions) throw new Error('bilinmeyen sürüm');
  return rec;
}

/**
 * Kayıtlı portföy yoksa null. Çözülemezse hata fırlatır (veri sessizce silinmez).
 * Geçici dosya varsa önce o denenir: GCM bütünlük kontrolünden geçtiyse yazma tamamlanmıştır
 * ve ana dosyadan yenidir. Geçemezse (yarım yazılmış) atılır ve ana dosya kullanılır.
 */
export async function loadPortfolio(): Promise<StoredPortfolio | null> {
  if (!storageAvailable) return memory;
  const main = file(FILE_NAME);
  const tmp = file(TMP_NAME);
  if (!main.exists && !tmp.exists) return null;
  const key = await getKey(false);
  if (!key) throw new StoreError('Şifreleme anahtarı bulunamadı (uygulama başka cihaza geri yüklenmiş olabilir).');

  if (tmp.exists) {
    try {
      const rec = await decrypt(tmp, key);
      if (main.exists) main.delete();
      tmp.moveSync(file(FILE_NAME));
      log.warn('yarıda kalan kayıt tamamlandı');
      return rec;
    } catch {
      tmp.delete();  // yarım yazılmış: son tam kayıt ana dosyadadır
    }
  }
  if (!main.exists) return null;
  try {
    return await decrypt(main, key);
  } catch (e) {
    log.error('portföy dosyası çözülemedi', { message: String(e) });
    throw new StoreError('Kayıtlı portföy okunamadı.');
  }
}

/** Tüm yerel portföy verisini ve anahtarı siler. */
export async function wipePortfolio(): Promise<void> {
  memory = null;
  if (!storageAvailable) return;
  for (const n of [FILE_NAME, TMP_NAME]) { const f = file(n); if (f.exists) f.delete(); }
  await SecureStore.deleteItemAsync(KEY_NAME, SS_OPTS);
}

export class StoreError extends Error {}
