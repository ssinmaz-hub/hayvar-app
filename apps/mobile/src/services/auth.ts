/**
 * Biyometrik giriş ve uygulama kilidi.
 *  - Açılışta ve arka planda `LOCK_AFTER_MS`'den uzun kalınca kilitlenir.
 *  - Biyometri yoksa veya kayıtlı değilse cihaz şifresine düşer.
 *  - Kritik işlemler (veri izni verme, cihaz oturumu kapatma) `confirmCritical` ister.
 */
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';

export const LOCK_AFTER_MS = 60_000;

export async function biometricStatus() {
  const hasHardware = await LocalAuthentication.hasHardwareAsync();
  const enrolled = hasHardware && (await LocalAuthentication.isEnrolledAsync());
  const types = enrolled ? await LocalAuthentication.supportedAuthenticationTypesAsync() : [];
  const label = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION) ? 'Yüz tanıma'
    : types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT) ? 'Parmak izi' : 'Cihaz şifresi';
  return { hasHardware, enrolled, label };
}

export async function authenticate(reason = 'Hayvar\'ı açmak için doğrulayın'): Promise<boolean> {
  const r = await LocalAuthentication.authenticateAsync({
    promptMessage: reason,
    cancelLabel: 'Vazgeç',
    fallbackLabel: 'Şifre kullan',
    disableDeviceFallback: false,
  });
  return r.success;
}

/**
 * Kritik işlem onayı. Web'de cihaz doğrulaması (biyometri/cihaz şifresi) yoktur: orada ekranlardaki
 * iki adımlı onay (önce özet, sonra ayrı onay düğmesi) yeterli sayılır.
 */
export const confirmCritical = async (what: string) =>
  Platform.OS === 'web' ? true : authenticate(`${what} için doğrulayın`);

/** Uygulama kilidi durumu. `enabled` false ise kilit hiç devreye girmez. */
export function useAppLock(requested: boolean) {
  // Web'de biyometri ve güvenli depo yok: kilit yalnızca iOS/Android'de çalışır.
  const enabled = requested && Platform.OS !== 'web';
  const [locked, setLocked] = useState(enabled);
  const backgroundedAt = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) { setLocked(false); return; }
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background' || state === 'inactive') backgroundedAt.current = Date.now();
      if (state === 'active' && backgroundedAt.current && Date.now() - backgroundedAt.current > LOCK_AFTER_MS) setLocked(true);
    });
    return () => sub.remove();
  }, [enabled]);

  const unlock = async () => { if (await authenticate()) setLocked(false); };
  return { locked, unlock };
}
