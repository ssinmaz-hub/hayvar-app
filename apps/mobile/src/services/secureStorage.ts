/**
 * Yerel şifreli saklama.
 *
 * expo-secure-store iOS'ta Keychain, Android'de Keystore ile şifrelenmiş depolama kullanır.
 * Android'de tek değer için yaklaşık 2 KB sınırı olduğundan büyük veriler (işlem listesi gibi)
 * parçalara bölünerek saklanır. Portföy verisi, oturum belirteci ve kampanya bilgisi yalnızca
 * buradan okunup yazılır; AsyncStorage gibi şifresiz depolar kullanılmaz.
 */
import * as SecureStore from 'expo-secure-store';

const CHUNK = 1800;
const OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY, // yedeğe/başka cihaza taşınmaz
};

const safeKey = (k: string) => k.replace(/[^A-Za-z0-9._-]/g, '_');

export async function setSecure(key: string, value: unknown): Promise<void> {
  const k = safeKey(key);
  const json = JSON.stringify(value);
  const parts = Math.ceil(json.length / CHUNK) || 1;
  const old = Number((await SecureStore.getItemAsync(`${k}.n`, OPTS)) ?? 0);
  for (let i = 0; i < parts; i++) {
    await SecureStore.setItemAsync(`${k}.${i}`, json.slice(i * CHUNK, (i + 1) * CHUNK), OPTS);
  }
  await SecureStore.setItemAsync(`${k}.n`, String(parts), OPTS);
  for (let i = parts; i < old; i++) await SecureStore.deleteItemAsync(`${k}.${i}`, OPTS);
}

export async function getSecure<T>(key: string): Promise<T | null> {
  const k = safeKey(key);
  const n = Number((await SecureStore.getItemAsync(`${k}.n`, OPTS)) ?? 0);
  if (!n) return null;
  let json = '';
  for (let i = 0; i < n; i++) json += (await SecureStore.getItemAsync(`${k}.${i}`, OPTS)) ?? '';
  try { return JSON.parse(json) as T; } catch { return null; }
}

export async function deleteSecure(key: string): Promise<void> {
  const k = safeKey(key);
  const n = Number((await SecureStore.getItemAsync(`${k}.n`, OPTS)) ?? 0);
  for (let i = 0; i < n; i++) await SecureStore.deleteItemAsync(`${k}.${i}`, OPTS);
  await SecureStore.deleteItemAsync(`${k}.n`, OPTS);
}

export const KEYS = {
  settings: 'settings',
  attribution: 'attribution',
  portfolio: 'portfolio',
  session: 'session',
} as const;
