/**
 * Web'de şifreli kalıcı kayıt (IndexedDB + WebCrypto).
 *
 *  - AES-GCM 256 anahtarı tarayıcıda "dışa aktarılamaz" CryptoKey olarak üretilir ve IndexedDB'de
 *    saklanır: sayfadaki kod bile anahtarın kendisini okuyamaz, yalnızca şifreleme/çözme yapar.
 *  - Portföy JSON'u her kayıtta yeni rastgele IV ile şifrelenir; ek doğrulama verisi (AAD) sabit.
 *  - IndexedDB veya WebCrypto yoksa (gizli pencere, kısıtlı çerçeve) `available()` false döner;
 *    uygulama bellekte çalışır ve kullanıcıya yedek almasını söyler.
 */
const DB = 'hayvar';
const STORE = 'kv';
const KEY_ID = 'portfolio.aes.v1';
const DATA_ID = 'portfolio.v1';
const AAD = new TextEncoder().encode('hayvar-portfolio-v1');

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => { d.close(); resolve(req ? req.result : undefined); };
    t.onerror = () => { d.close(); reject(t.error); };
    t.onabort = () => { d.close(); reject(t.error); };
  });
}

let probe: Promise<boolean> | null = null;
/** Bu tarayıcıda kalıcı şifreli kayıt yapılabiliyor mu (bir kez denenir). */
export function available(): Promise<boolean> {
  probe ??= (async () => {
    try {
      if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) return false;
      await tx('readwrite', (s) => s.put(1, 'probe'));
      return (await tx<number>('readonly', (s) => s.get('probe'))) === 1;
    } catch { return false; }
  })();
  return probe;
}

async function key(create: boolean): Promise<CryptoKey | null> {
  const k = await tx<CryptoKey>('readonly', (s) => s.get(KEY_ID));
  if (k) return k;
  if (!create) return null;
  const nk = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await tx('readwrite', (s) => s.put(nk, KEY_ID));
  return nk;
}

export async function save(json: string): Promise<void> {
  const k = (await key(true))!;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, k, new TextEncoder().encode(json));
  await tx('readwrite', (s) => s.put({ iv, data }, DATA_ID));
}

/** Kayıt yoksa null; çözülemezse hata fırlatır (veri sessizce silinmez). */
export async function load(): Promise<string | null> {
  const rec = await tx<{ iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }>('readonly', (s) => s.get(DATA_ID));
  if (!rec) return null;
  const k = await key(false);
  if (!k) throw new Error('anahtar yok');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv, additionalData: AAD }, k, rec.data);
  return new TextDecoder('utf-8', { fatal: true }).decode(plain);
}

export async function wipe(): Promise<void> {
  await tx('readwrite', (s) => { s.delete(DATA_ID); s.delete(KEY_ID); });
}
