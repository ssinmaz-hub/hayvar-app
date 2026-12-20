/**
 * Hayvar mobil — kök bileşen.
 * Sekmeler: Portföy · İşlemler · Temettü · Alarmlar · Brifing · Kartlar · Güvenlik
 * Gizlilik modu (tutar maskesi) varsayılan AÇIK başlar ve şifreli depoda saklanır.
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { PortfolioScreen } from './src/screens/PortfolioScreen';
import { AlertsScreen } from './src/screens/AlertsScreen';
import { BriefingScreen } from './src/screens/BriefingScreen';
import { CardsScreen } from './src/screens/CardsScreen';
import { DividendsScreen } from './src/screens/DividendsScreen';
import { SecurityScreen } from './src/screens/SecurityScreen';
import { TransactionsScreen } from './src/screens/TransactionsScreen';
import { useAppData, usePortfolioState } from './src/services/data';
import { useAppLock } from './src/services/auth';
import { useDeepLinkRoute } from './src/services/attribution';
import { getSecure, KEYS, setSecure } from './src/services/secureStorage';
import { colors, font, space } from './src/theme';

type Tab = 'portfolio' | 'transactions' | 'dividends' | 'alerts' | 'briefing' | 'cards' | 'security';
const TABS: { key: Tab; label: string }[] = [
  { key: 'portfolio', label: 'Portföy' },
  { key: 'transactions', label: 'İşlemler' },
  { key: 'dividends', label: 'Temettü' },
  { key: 'alerts', label: 'Alarmlar' },
  { key: 'briefing', label: 'Brifing' },
  { key: 'cards', label: 'Kartlar' },
  { key: 'security', label: 'Güvenlik' },
];

interface Settings { hidden: boolean; lockEnabled: boolean }

export default function App() {
  const [tab, setTab] = useState<Tab>('portfolio');
  const [settings, setSettings] = useState<Settings>({ hidden: true, lockEnabled: true });
  const [focusId, setFocusId] = useState<string | null>(null);
  const pf = usePortfolioState();
  const { data, error, loading, refresh } = useAppData(pf);
  const { locked, unlock } = useAppLock(settings.lockEnabled);
  const route = useDeepLinkRoute();

  useEffect(() => { getSecure<Settings>(KEYS.settings).then((s) => s && setSettings(s)).catch(() => undefined); }, []);
  const update = (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    void setSecure(KEYS.settings, next);
  };

  // Deep-link: hayvar.app/v/THYAO -> Kartlar sekmesinde doğrulama kartı
  useEffect(() => {
    if (!route || !data) return;
    if (route.screen === 'verify' || route.screen === 'asset') {
      const inst = data.portfolio.instruments.find((i) => i.symbol === route.symbol);
      setFocusId(inst?.id ?? null);
      setTab('cards');
    } else if (route.screen === 'briefing') setTab('briefing');
    // TODO(deeplink): asset detay, temettü takvimi ve fon karşılaştırma ekranları Faz 2'de.
  }, [route, data]);

  if (locked) {
    return (
      <SafeAreaView style={[st.root, st.center]}>
        <Text style={st.lockTitle}>Hayvar kilitli</Text>
        <Pressable style={st.unlock} onPress={unlock} accessibilityRole="button"><Text style={st.unlockText}>Kilidi aç</Text></Pressable>
      </SafeAreaView>
    );
  }

  let body: React.ReactNode;
  if (tab === 'transactions' && pf.ready) {
    body = <TransactionsScreen pf={pf} hidden={settings.hidden} />;
  } else if (tab === 'dividends') {
    body = <DividendsScreen />;
  } else if (tab === 'security') {
    body = <SecurityScreen lockEnabled={settings.lockEnabled} onLockChange={(v) => update({ lockEnabled: v })}
      hasOwnData={!pf.isSample} onWipe={pf.wipe} portfolio={pf.portfolio} storage={pf.storage} onRestore={pf.restore} />;
  } else if (!data) {
    body = (
      <View style={st.center}>
        {loading ? <ActivityIndicator /> : <Text style={st.err}>{error}</Text>}
        {!loading ? <Pressable onPress={refresh}><Text style={st.retry}>Tekrar dene</Text></Pressable> : null}
      </View>
    );
  } else if (tab === 'portfolio') {
    body = <PortfolioScreen data={data} hidden={settings.hidden} onToggleHidden={() => update({ hidden: !settings.hidden })}
      onRefresh={refresh} refreshing={loading} onVerify={(id) => { setFocusId(id); setTab('cards'); }}
      onStartOwn={() => { void pf.startOwn().then(() => setTab('transactions')); }} onAddTransaction={() => setTab('transactions')} />;
  } else if (tab === 'alerts') body = <AlertsScreen data={data} />;
  else if (tab === 'briefing') body = <BriefingScreen data={data} />;
  else body = <CardsScreen key={focusId ?? 'pf'} data={data} focusId={focusId} />;

  return (
    <SafeAreaView style={st.root}>
      <StatusBar style="dark" />
      {pf.storage === 'memory' && !pf.isSample && tab !== 'security' ? (
        <Pressable onPress={() => setTab('security')} style={st.banner} accessibilityRole="button">
          <Text style={st.bannerText}>Bu tarayıcı kalıcı kayda izin vermiyor; sayfa kapanınca veriler kaybolur. Yedek almak için dokunun.</Text>
        </Pressable>
      ) : null}
      <View style={{ flex: 1 }}>{body}</View>
      <View style={st.tabs} accessibilityRole="tablist">
        {TABS.map((t) => (
          <Pressable key={t.key} style={st.tab} onPress={() => { setTab(t.key); if (t.key !== 'cards') setFocusId(null); }}
            accessibilityRole="tab" accessibilityState={{ selected: tab === t.key }}>
            <Text style={[st.tabText, tab === t.key && st.tabActive]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  tabs: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.card, paddingBottom: space.s },
  tab: { flex: 1, alignItems: 'center', paddingVertical: space.m },
  tabText: { fontSize: 11, color: colors.muted, fontWeight: '600' },
  tabActive: { color: colors.accent },
  lockTitle: { fontSize: font.xl, fontWeight: '800', color: colors.ink, marginBottom: space.l },
  unlock: { backgroundColor: colors.accent, paddingHorizontal: space.xl, paddingVertical: space.m, borderRadius: 12 },
  unlockText: { color: '#fff', fontWeight: '700' },
  err: { color: colors.down, textAlign: 'center', marginBottom: space.m },
  retry: { color: colors.accent, fontWeight: '700' },
  banner: { backgroundColor: colors.warnBg, paddingHorizontal: space.l, paddingVertical: space.s },
  bannerText: { color: colors.ink, fontSize: 12, fontWeight: '600' },
});
