/**
 * Sabah/akşam brifingi + açıklanabilir AI özet kartı.
 * Her satır veriden gelir; kaynaklar dokunulabilir bağlantıdır; tutarlar gizli.
 * TODO(brifing): Piyasa göstergeleri (XU100, S&P 500, gram altın) backend'e eklenince
 * buradaki türetilmiş liste kaldırılacak. Push ile 08:30 / 18:30'da gönderim.
 */
import React, { useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { buildBriefing, formatTRDateTime, isPublishable, rulesSummaryCard, type MarketIndicator } from '@hayvar/core';
import { Card, Disclaimer, Notice, SectionTitle, Segmented } from '../components/ui';
import { colors, font, space } from '../theme';
import { summarize, type AppData } from '../services/data';

export function BriefingScreen({ data }: { data: AppData }) {
  const [kind, setKind] = useState<'morning' | 'evening'>('morning');
  const now = new Date().toISOString();

  const { briefing, ai } = useMemo(() => {
    // TODO(brifing): günlük değişim için önceki kapanış kuru backend'den alınacak.
    const indicators: MarketIndicator[] = [
      { key: 'USDTRY', label: 'USD/TRY', value: data.fx.toTRY.USD, decimals: 4, asOf: data.fx.asOf, source: data.fx.source },
      { key: 'EURTRY', label: 'EUR/TRY', value: data.fx.toTRY.EUR, decimals: 4, asOf: data.fx.asOf, source: data.fx.source },
      ...(data.rates.TCMB_POLICY !== undefined
        ? [{ key: 'TCMB', label: 'Politika faizi (%)', value: data.rates.TCMB_POLICY * 100, asOf: data.fx.asOf, source: 'örnek' }]
        : []),
    ];
    return {
      briefing: buildBriefing({ kind, now, indicators, summary: summarize(data, 'TRY'), quotes: data.quotes, names: data.names,
        events: data.events, news: data.news }),
      ai: rulesSummaryCard('Portföyünüzle ilgili bildirimler', data.news, now),
    };
  }, [data, kind]);

  return (
    <ScrollView contentContainerStyle={st.wrap}>
      <View style={st.head}>
        <Text style={st.h1}>{kind === 'morning' ? 'Sabah brifingi' : 'Akşam brifingi'}</Text>
        <Segmented value={kind} onChange={setKind} options={[{ value: 'morning', label: 'Sabah' }, { value: 'evening', label: 'Akşam' }]} />
      </View>
      <Text style={st.meta}>~{Math.ceil(briefing.readingSeconds / 60)} dk okuma · veri zamanı {formatTRDateTime(briefing.dataAsOf)}</Text>

      {briefing.sections.map((sec) => (
        <Card key={sec.id}>
          <SectionTitle>{sec.title}</SectionTitle>
          {sec.lines.map((l) => <Text key={l} style={st.line}>• {l}</Text>)}
        </Card>
      ))}

      {isPublishable(ai) ? (
        <Card>
          <SectionTitle right={<Text style={st.badge}>{ai.generator === 'rules-v1' ? 'Kural tabanlı' : 'Yapay zekâ'}</Text>}>{ai.title}</SectionTitle>
          {ai.bullets.map((b, i) => (
            <Text key={i} style={st.line}>• {b.text} <Text style={st.cite}>[{b.sourceIndex + 1}]</Text></Text>
          ))}
          <View style={st.sources}>
            {ai.sources.map((src, i) => (
              <Pressable key={i} onPress={() => Linking.openURL(src.url)} accessibilityRole="link">
                <Text style={st.src}>[{i + 1}] {src.publisher} · {src.title} · {formatTRDateTime(src.publishedAt)}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={st.small}>{ai.assumptions.join(' ')}</Text>
          <Text style={st.small}>{ai.disclaimer}</Text>
        </Card>
      ) : <Notice text="Özet kartı uyum denetiminden geçmediği için gösterilmiyor." />}

      <Disclaimer text={briefing.disclaimer} />
    </ScrollView>
  );
}

const st = StyleSheet.create({
  wrap: { padding: space.l, paddingBottom: 96 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  h1: { fontSize: font.xl, fontWeight: '800', color: colors.ink },
  meta: { fontSize: font.s, color: colors.muted, marginBottom: space.m, marginTop: 4 },
  line: { fontSize: font.m, color: colors.ink, marginBottom: 6, lineHeight: 20 },
  cite: { color: colors.accent, fontSize: font.s },
  badge: { fontSize: 11, color: colors.accent, fontWeight: '700' },
  sources: { marginTop: space.s, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: space.s },
  src: { fontSize: font.s, color: colors.accent, marginBottom: 4 },
  small: { fontSize: 11, color: colors.muted, marginTop: space.s },
});
