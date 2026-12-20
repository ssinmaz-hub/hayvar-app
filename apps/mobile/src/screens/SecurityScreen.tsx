/**
 * Güvenlik & izin şeffaflığı.
 *  - Biyometrik kilit (aç/kapat), arka planda 60 sn sonra otomatik kilit
 *  - Cihaz/oturum listesi ve tek dokunuşla oturum kapatma (biyometrik onaylı)
 *  - Veri izinleri: her iznin ne için kullanıldığı, kimle paylaşıldığı, ne zaman verildiği
 *
 * TODO(oturum): Oturum listesi ve kapatma backend'de (giriş sistemi, Adım 5).
 * TODO(açık bankacılık): Hesap bağlama, lisanslı ÖHVPS sağlayıcısı üzerinden; izin süresi ve
 * kapsamı burada gösterilir, iptal tek dokunuştur.
 */
import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { formatTRDateTime, type Portfolio } from '@hayvar/core';
import { Button, Card, Disclaimer, Notice, Row, SectionTitle } from '../components/ui';
import { colors, font, space } from '../theme';
import { biometricStatus, confirmCritical, LOCK_AFTER_MS } from '../services/auth';
import type { StorageMode } from '../services/data';
import { BackupPanel } from './BackupPanel';

interface Permission {
  key: string;
  title: string;
  purpose: string;
  sharedWith: string;
  granted: boolean;
  grantedAt?: string;
}

const INITIAL_PERMISSIONS: Permission[] = [
  { key: 'notifications', title: 'Bildirimler', purpose: 'Alarm ve brifing bildirimleri', sharedWith: 'Apple/Google bildirim servisi', granted: true, grantedAt: '2026-12-01T08:00:00Z' },
  { key: 'analytics', title: 'Anonim kullanım analitiği', purpose: 'Hangi ekranların kullanıldığı (tutar ve kimlik içermez)', sharedWith: 'Hayvar', granted: false },
  { key: 'benchmark', title: 'Anonim kıyaslama', purpose: 'Dağılım oranlarınızın toplulukla karşılaştırılması (tutar gönderilmez)', sharedWith: 'Hayvar', granted: false },
  { key: 'open_banking', title: 'Banka hesabı bağlama', purpose: 'Bakiye ve işlemleri otomatik içe aktarma', sharedWith: 'Lisanslı açık bankacılık sağlayıcısı (bağlanmadı)', granted: false },
];

const SESSIONS = [
  { id: 's1', device: 'Bu cihaz', lastSeen: new Date().toISOString(), current: true },
  { id: 's2', device: 'iPad · Safari', lastSeen: '2026-12-15T19:42:00Z', current: false },
];

export function SecurityScreen({ lockEnabled, onLockChange, hasOwnData, onWipe, portfolio, storage, onRestore }: {
  lockEnabled: boolean; onLockChange: (v: boolean) => void; hasOwnData: boolean; onWipe: () => Promise<void>;
  portfolio: Portfolio; storage: StorageMode | null; onRestore: (p: Portfolio) => Promise<void>;
}) {
  const [bio, setBio] = useState<{ enrolled: boolean; label: string } | null>(null);
  const [perms, setPerms] = useState(INITIAL_PERMISSIONS);
  const [sessions, setSessions] = useState(SESSIONS);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => { biometricStatus().then(setBio).catch(() => setBio({ enrolled: false, label: 'Cihaz şifresi' })); }, []);

  const toggleLock = async (v: boolean) => {
    if (await confirmCritical(v ? 'Uygulama kilidini açmak' : 'Uygulama kilidini kapatmak')) onLockChange(v);
  };

  const togglePerm = async (p: Permission, v: boolean) => {
    if (v && !(await confirmCritical(`"${p.title}" iznini vermek`))) return;  // izin vermek onay ister, geri almak istemez
    setPerms((list) => list.map((x) => (x.key === p.key ? { ...x, granted: v, grantedAt: v ? new Date().toISOString() : undefined } : x)));
    setMsg(v ? `${p.title} izni verildi.` : `${p.title} izni geri alındı.`);
  };

  const endSession = async (id: string) => {
    if (!(await confirmCritical('Oturumu kapatmak'))) return;
    setSessions((list) => list.filter((x) => x.id !== id));
    setMsg('Oturum kapatıldı.');
  };

  const [confirmWipe, setConfirmWipe] = useState(false);
  const wipe = async () => {
    setConfirmWipe(false);
    if (!(await confirmCritical('Portföy verilerini silmek'))) return;
    try { await onWipe(); setMsg('Portföy verileriniz ve şifreleme anahtarı bu cihazdan silindi.'); }
    catch { setMsg('Silme tamamlanamadı; tekrar deneyin.'); }
  };

  return (
    <ScrollView contentContainerStyle={st.wrap}>
      {msg ? <Notice tone="info" text={msg} /> : null}
      <BackupPanel portfolio={portfolio} hasOwnData={hasOwnData} storage={storage} onRestore={onRestore} />
      <Card>
        <SectionTitle>Giriş</SectionTitle>
        <View style={st.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={st.title}>{bio?.label ?? 'Biyometri'} ile kilit</Text>
            <Text style={st.sub}>{bio?.enrolled === false ? 'Cihazda kayıtlı biyometri yok; cihaz şifresi kullanılır.' : `Arka planda ${LOCK_AFTER_MS / 1000} saniyeden uzun kalınca kilitlenir.`}</Text>
          </View>
          <Switch value={lockEnabled} onValueChange={toggleLock} accessibilityLabel="Uygulama kilidi" />
        </View>
      </Card>

      <Card>
        <SectionTitle>Cihazlar ve oturumlar</SectionTitle>
        {sessions.map((x) => (
          <View key={x.id} style={st.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={st.title}>{x.device}</Text>
              <Text style={st.sub}>Son etkinlik {formatTRDateTime(x.lastSeen)}</Text>
            </View>
            {x.current ? <Text style={st.sub}>Etkin</Text> : <Text style={st.link} onPress={() => endSession(x.id)}>Oturumu kapat</Text>}
          </View>
        ))}
      </Card>

      <Card>
        <SectionTitle>Veri izinleri</SectionTitle>
        {perms.map((p) => (
          <View key={p.key} style={st.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={st.title}>{p.title}</Text>
              <Text style={st.sub}>{p.purpose}</Text>
              <Text style={st.sub}>Paylaşılan: {p.sharedWith}{p.grantedAt ? ` · verildi ${formatTRDateTime(p.grantedAt)}` : ''}</Text>
            </View>
            <Switch value={p.granted} onValueChange={(v) => togglePerm(p, v)} disabled={p.key === 'open_banking'} accessibilityLabel={p.title} />
          </View>
        ))}
      </Card>

      <Card>
        <SectionTitle>Verileriniz</SectionTitle>
        <Row left="Portföy ve işlemler" right={storage === 'browser' ? 'Tarayıcıda şifreli' : storage === 'memory' ? 'Yalnızca bellekte' : 'Cihazda şifreli'} tone="muted" />
        <Row left="Kampanya bilgisi" right="Cihazda şifreli" tone="muted" />
        <Row left="Uygulama logları" right="Tutar ve kimlik maskeli" tone="muted" />
        {hasOwnData ? (
          <View style={st.wipe}>
            {confirmWipe ? (
              <>
                <Text style={st.sub}>Tüm işlemleriniz bu cihazdan kalıcı olarak silinir. Önce yukarıdan yedek alabilirsiniz.</Text>
                <View style={{ flexDirection: 'row', marginTop: space.s }}>
                  <Button label="Kalıcı olarak sil" kind="danger" onPress={wipe} />
                  <Button label="Vazgeç" kind="secondary" onPress={() => setConfirmWipe(false)} />
                </View>
              </>
            ) : <Button label="Verilerimi sil" kind="secondary" onPress={() => setConfirmWipe(true)} />}
          </View>
        ) : null}
      </Card>
      <Disclaimer text="Hayvar emir iletmez ve hesabınızda işlem yapamaz." />
    </ScrollView>
  );
}

const st = StyleSheet.create({
  wrap: { padding: space.l, paddingBottom: 96 },
  switchRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.s, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  title: { fontSize: font.m, fontWeight: '600', color: colors.ink },
  sub: { fontSize: font.s, color: colors.muted, marginTop: 2 },
  link: { fontSize: font.s, color: colors.down, fontWeight: '700' },
  wipe: { marginTop: space.m },
});
