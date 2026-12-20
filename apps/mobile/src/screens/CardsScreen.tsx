/**
 * Paylaşılabilir karar kartları + "Veride doğrulama" kartı.
 * Kart görüntüsü 4:5 oranındadır (Instagram akışı / carousel uyumlu). Tutar içermez;
 * altta veri zamanı, varsayımlar, uyarı ve denetim kodu (fingerprint) bulunur.
 * "Denetim modu" açıkken kartın üretim bilgileri de görüntüye eklenir.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import {
  buildShareLink, FeatureLockedError, formatTRDateTime, portfolioCard, stampFooter, verificationCard,
  type AnalystConsensus, type DecisionCard, type FairValue, type Health, type Valuation,
} from '@hayvar/core';
import { AllocationBar, Card, Chip, Disclaimer, Legend, Notice } from '../components/ui';
import { colors, font, radius, space } from '../theme';
import { providers, summarize, type AppData } from '../services/data';
import { ValuationDetails } from './ValuationDetails';
import { AnalystDetails, FairValueDetails, HealthDetails } from './AnalysisDetails';
import { log } from '../services/logger';

export function CardsScreen({ data, focusId }: { data: AppData; focusId?: string | null }) {
  const holdings = data.portfolio.instruments;
  const [selected, setSelected] = useState<string>(focusId ?? 'portfolio');
  const [audit, setAudit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shotRef = useRef<React.ComponentRef<typeof View>>(null);
  const [valuation, setValuation] = useState<Valuation | null>(null);
  const [valState, setValState] = useState<'idle' | 'loading' | 'locked' | 'error'>('idle');

  // Seçilen hissenin çarpanları (backend değerleme motoru; fon/altın için yok)
  useEffect(() => {
    setValuation(null);
    if (selected === 'portfolio') { setValState('idle'); return; }
    let alive = true;
    setValState('loading');
    providers.fundamentals.getValuation(selected)
      .then((v) => { if (alive) { setValuation(v); setValState('idle'); } })
      .catch((e) => {
        if (!alive) return;
        if (e instanceof FeatureLockedError) setValState('locked');
        else { log.warn('çarpanlar alınamadı', { message: String(e) }); setValState('error'); }
      });
    return () => { alive = false; };
  }, [selected]);

  // Model değeri ve sağlık skoru (Pro): kartta değil, yalnızca ayrıntı bölümünde
  type Load<T> = { data: T | null; state: 'idle' | 'loading' | 'locked' | 'error' };
  const [fair, setFair] = useState<Load<FairValue>>({ data: null, state: 'idle' });
  const [health, setHealth] = useState<Load<Health>>({ data: null, state: 'idle' });
  const [analysts, setAnalysts] = useState<Load<AnalystConsensus>>({ data: null, state: 'idle' });
  useEffect(() => {
    setFair({ data: null, state: 'idle' });
    setHealth({ data: null, state: 'idle' });
    setAnalysts({ data: null, state: 'idle' });
    if (selected === 'portfolio') return;
    let alive = true;
    const run = <T,>(p: Promise<T | null>, set: (v: Load<T>) => void, what: string) => {
      set({ data: null, state: 'loading' });
      p.then((d) => { if (alive) set({ data: d, state: 'idle' }); })
        .catch((e) => {
          if (!alive) return;
          if (e instanceof FeatureLockedError) set({ data: null, state: 'locked' });
          else { log.warn(`${what} alınamadı`, { message: String(e) }); set({ data: null, state: 'error' }); }
        });
    };
    run(providers.fundamentals.getFairValue(selected), setFair, 'model değeri');
    run(providers.fundamentals.getHealth(selected), setHealth, 'sağlık skoru');
    run(providers.fundamentals.getAnalysts(selected), setAnalysts, 'analist görüşleri');
    return () => { alive = false; };
  }, [selected]);

  const card: DecisionCard | null = useMemo(() => {
    try {
      if (selected === 'portfolio') return portfolioCard(summarize(data, 'TRY'));
      const inst = holdings.find((i) => i.id === selected)!;
      const history = data.history.get(inst.id) ?? [];
      return verificationCard({ symbol: inst.symbol, name: inst.name, assetClass: inst.assetClass, asOf: new Date().toISOString(),
        history, leverage: inst.leverage ?? null, valuation,
        sources: [data.quotes.find((q) => q.instrumentId === inst.id)?.source ?? 'Hayvar'] });
    } catch (e) {
      log.warn('kart üretilemedi', { message: String(e) });
      return null;
    }
  }, [selected, data, valuation]);

  const share = async () => {
    setError(null);
    try {
      if (!shotRef.current) return;
      const uri = await captureRef(shotRef.current, { format: 'png', quality: 1, result: 'tmpfile' });
      if (!(await Sharing.isAvailableAsync())) { setError('Bu cihazda paylaşım kullanılamıyor.'); return; }
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Kartı paylaş' });
    } catch (e) {
      log.warn('paylaşım başarısız', { message: String(e) });
      setError('Kart paylaşılamadı.');
    }
  };

  const link = card ? buildShareLink('https://hayvar.app',
    selected === 'portfolio' ? { screen: 'home' } : { screen: 'verify', symbol: holdings.find((i) => i.id === selected)?.symbol ?? '' },
    { source: 'instagram', medium: 'card' }) : '';

  return (
    <ScrollView contentContainerStyle={st.wrap}>
      <View style={st.chips}>
        <Chip label="Portföyüm" active={selected === 'portfolio'} onPress={() => setSelected('portfolio')} />
        {holdings.map((i) => <Chip key={i.id} label={i.symbol} active={selected === i.id} onPress={() => setSelected(i.id)} />)}
      </View>

      {!card ? <Notice text="Kart oluşturulamadı: tutar içeren veya uyum denetiminden geçmeyen bir alan var." /> : (
        <>
          <View ref={shotRef} collapsable={false} style={st.shot}>
            <Text style={st.brand}>hayvar</Text>
            <Text style={st.title}>{card.title}</Text>
            {card.subtitle ? <Text style={st.subtitle}>{card.subtitle}</Text> : null}
            <View style={st.grid}>
              {card.metrics.map((m) => (
                <View key={m.label} style={st.metric}>
                  <Text style={st.mLabel}>{m.label}</Text>
                  <Text style={st.mValue}>{m.value}</Text>
                  {m.hint ? <Text style={st.mHint}>{m.hint}</Text> : null}
                </View>
              ))}
            </View>
            {card.allocation ? (
              <View style={{ marginTop: space.s }}>
                <AllocationBar slices={card.allocation} />
                <Legend items={card.allocation.map((a) => ({ label: a.label, value: a.weightText }))} />
              </View>
            ) : null}
            <Text style={st.foot}>{stampFooter(card.asOf)}</Text>
            {audit ? (
              <Text style={st.audit}>
                Denetim kodu {card.fingerprint} · Varsayımlar: {card.assumptions.join(' ')} · Kaynak: {card.dataSources.join(', ')} · Üretim {formatTRDateTime(new Date().toISOString())}
              </Text>
            ) : null}
          </View>

          <View style={st.actions}>
            <Pressable style={st.primary} onPress={share} accessibilityRole="button"><Text style={st.primaryText}>Görsel olarak paylaş</Text></Pressable>
            <Chip label={audit ? 'Denetim modu açık' : 'Denetim modu'} active={audit} onPress={() => setAudit(!audit)} />
          </View>
          {error ? <Notice text={error} /> : null}
          {valState === 'loading' ? <Text style={st.small}>Çarpanlar yükleniyor…</Text> : null}
          {valState === 'locked' ? <Notice tone="info" text="Çarpanlar planınızda yok." /> : null}
          {valState === 'error' ? <Notice text="Çarpanlar şu an alınamadı; kart fiyat verisiyle oluşturuldu." /> : null}
          {valuation ? <ValuationDetails v={valuation} /> : null}
          {health.state === 'locked' ? <Notice tone="info" text="Finansal sağlık skoru planınızda yok." /> : null}
          {health.state === 'error' ? <Notice text="Sağlık skoru şu an alınamadı." /> : null}
          {health.data ? <HealthDetails h={health.data} /> : null}
          {fair.state === 'locked' ? <Notice tone="info" text="Model değeri (adil değer) planınızda yok." /> : null}
          {fair.state === 'error' ? <Notice text="Model değeri şu an alınamadı." /> : null}
          {fair.data ? <FairValueDetails fv={fair.data} /> : null}
          {analysts.state === 'locked' ? <Notice tone="info" text="Analist görüşleri planınızda yok." /> : null}
          {analysts.data ? <AnalystDetails a={analysts.data} /> : null}
          <Card>
            <Text style={st.small}>Paylaşım bağlantısı (kampanya etiketli): {link}</Text>
            <Text style={st.small}>Kartlarda bakiye ve tutar yer almaz; yalnızca oran, çarpan, düşüş ve dağılım gösterilir.</Text>
          </Card>
        </>
      )}
      <Disclaimer />
    </ScrollView>
  );
}

const st = StyleSheet.create({
  wrap: { padding: space.l, paddingBottom: 96 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: space.s },
  shot: { aspectRatio: 4 / 5, backgroundColor: colors.ink, borderRadius: radius.l, padding: space.xl, justifyContent: 'flex-start' },
  brand: { color: '#8FB8DE', fontWeight: '800', letterSpacing: 1, fontSize: font.s },
  title: { color: '#fff', fontSize: font.xl, fontWeight: '800', marginTop: space.s },
  subtitle: { color: '#C9D6E3', fontSize: font.s, marginTop: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: space.l },
  metric: { width: '50%', marginBottom: space.m, paddingRight: space.s },
  mLabel: { color: '#9FB3C8', fontSize: 11 },
  mValue: { color: '#fff', fontSize: font.l, fontWeight: '800', fontVariant: ['tabular-nums'] },
  mHint: { color: '#9FB3C8', fontSize: 10 },
  foot: { color: '#9FB3C8', fontSize: 10, marginTop: 'auto' },
  audit: { color: '#F5C26B', fontSize: 9, marginTop: 4 },
  actions: { flexDirection: 'row', alignItems: 'center', marginTop: space.m, marginBottom: space.m },
  primary: { backgroundColor: colors.accent, paddingHorizontal: space.l, paddingVertical: space.m, borderRadius: radius.m, marginRight: space.m },
  primaryText: { color: '#fff', fontWeight: '700' },
  small: { fontSize: 11, color: colors.muted, marginBottom: 4 },
});
