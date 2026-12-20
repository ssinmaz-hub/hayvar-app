/**
 * Deep-link ve kampanya (UTM) yakalama.
 * Uygulama bir bağlantıyla açıldığında (YouTube açıklaması, Instagram bio/Reels, web sitesi)
 * rota çözülür, kampanya bilgisi şifreli depoya yazılır (ilk + son dokunuş).
 *
 * TODO(attribution): Mağaza üzerinden ilk kurulumda (deferred deep link) parametreyi taşımak
 * için bir MMP (AppsFlyer/Adjust/Branch) veya Play Install Referrer gerekir. Sunucuya
 * gönderim yalnızca kullanıcı analitik iznini verdiyse yapılır.
 */
import { useEffect, useState } from 'react';
import * as Linking from 'expo-linking';
import { mergeAttribution, parseDeepLink, type Attribution, type DeepLinkRoute } from '@hayvar/core';
import { getSecure, KEYS, setSecure } from './secureStorage';
import { log } from './logger';

type Stored = { first?: Attribution; last?: Attribution };

async function capture(url: string): Promise<DeepLinkRoute> {
  const { route, attribution } = parseDeepLink(url, new Date().toISOString());
  if (attribution) {
    try {
      const stored = (await getSecure<Stored>(KEYS.attribution)) ?? {};
      await setSecure(KEYS.attribution, mergeAttribution(stored, attribution));
      log.info('kampanya yakalandı', { source: attribution.source, campaign: attribution.campaign });
    } catch {
      log.warn('kampanya bilgisi saklanamadı (güvenli depo yok)');
    }
  }
  return route;
}

/** Açılış bağlantısını ve uygulama açıkken gelen bağlantıları dinler. */
export function useDeepLinkRoute() {
  const [route, setRoute] = useState<DeepLinkRoute | null>(null);
  useEffect(() => {
    Linking.getInitialURL()
      .then(async (u) => { if (u) setRoute(await capture(u)); })
      .catch(() => undefined);
    const sub = Linking.addEventListener('url', ({ url }) => { void capture(url).then(setRoute); });
    return () => sub.remove();
  }, []);
  return route;
}
