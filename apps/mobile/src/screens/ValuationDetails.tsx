/**
 * "Nasıl hesaplandı?" — çarpanların formülü, girdileri, kaynağı ve geçmişi.
 * Paylaşılan kart görselinin parçası değildir (şirket rakamları burada tutar olarak görünür).
 */
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  formatMetricValue, formatMultiple, formatPercent, formatTRDate, inputText, valuationText,
  type Valuation, type ValuationMetric,
} from '@hayvar/core';
import { Card, SectionTitle } from '../components/ui';
import { colors, font, space } from '../theme';

export function ValuationDetails({ v }: { v: Valuation }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Card>
      <SectionTitle>Çarpanlar · nasıl hesaplandı?</SectionTitle>
      <Text style={st.meta}>
        {v.fiscalYear ? `${v.fiscalYear} yıllık raporu` : 'Yıllık rapor yok'} · fiyat {formatTRDate(v.priceDay)} ·
        finansallar {v.reportingCurrency}{v.priceCurrency !== v.reportingCurrency ? ` (fiyat ${v.priceCurrency}, piyasa değeri ${v.reportingCurrency}'ye çevrildi)` : ''}
      </Text>
      {v.metrics.map((m) => (
        <MetricRow key={m.key} m={m} open={open === m.key} onToggle={() => setOpen(open === m.key ? null : m.key)} />
      ))}

      {v.history.length ? (
        <View style={st.block}>
          <Text style={st.h}>Yıl sonu çarpanları</Text>
          <View style={st.tr}>
            {['Yıl', 'F/K', 'PD/DD', 'FD/FAVÖK', 'Tem. v.'].map((h) => <Text key={h} style={[st.td, st.th]}>{h}</Text>)}
          </View>
          {v.history.map((h) => (
            <View key={h.fiscalYear} style={st.tr}>
              <Text style={st.td}>{h.fiscalYear}</Text>
              <Text style={st.td}>{h.pe != null ? formatMultiple(h.pe) : 'Zarar/–'}</Text>
              <Text style={st.td}>{formatMultiple(h.pb)}</Text>
              <Text style={st.td}>{formatMultiple(h.evEbitda)}</Text>
              <Text style={st.td}>{formatPercent(h.dividendYield)}</Text>
            </View>
          ))}
          <Text style={st.meta}>Her yılın çarpanı, o yılın mali yıl sonu kapanış fiyatıyla hesaplanır.</Text>
        </View>
      ) : v.locked.includes('multiples_history') ? (
        <Text style={st.meta}>Geçmiş çarpanlar ve medyan Pro planında.</Text>
      ) : null}

      {v.notes.length ? (
        <View style={st.block}>
          <Text style={st.h}>Notlar</Text>
          {v.notes.map((n) => <Text key={n} style={st.note}>• {n}</Text>)}
        </View>
      ) : null}
      <Text style={st.meta}>Kaynak: {v.source}. Çarpanlar geçmiş verinin özetidir; gelecek getiriyi göstermez.</Text>
    </Card>
  );
}

function MetricRow({ m, open, onToggle }: { m: ValuationMetric; open: boolean; onToggle: () => void }) {
  const ok = m.status === 'ok' && m.value != null;
  return (
    <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }}
      accessibilityHint="Formülü ve girdileri gösterir" style={st.row}>
      <View style={st.rowHead}>
        <Text style={st.label}>{m.label}</Text>
        <Text style={[st.value, !ok && st.muted]}>{valuationText(m)}</Text>
      </View>
      {m.median ? <Text style={st.meta}>{m.median.years} yıl medyanı {formatMetricValue(m.unit, m.median.value)}</Text> : null}
      {!ok && m.note && !open ? <Text style={st.meta}>{m.note}</Text> : null}
      {open ? (
        <View style={st.detail}>
          <Text style={st.formula}>{m.formula}</Text>
          {m.inputs.map((i, k) => <Text key={k} style={st.input}>{inputText(i)}</Text>)}
          {m.note ? <Text style={st.note}>{m.note}</Text> : null}
        </View>
      ) : null}
    </Pressable>
  );
}

const st = StyleSheet.create({
  meta: { fontSize: 11, color: colors.muted, marginTop: 2 },
  row: { paddingVertical: space.s, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  rowHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { fontSize: font.m, fontWeight: '600', color: colors.ink },
  value: { fontSize: font.m, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] },
  muted: { color: colors.muted, fontWeight: '600' },
  detail: { marginTop: space.s, backgroundColor: colors.bg, borderRadius: 8, padding: space.s },
  formula: { fontSize: font.s, fontWeight: '700', color: colors.ink, marginBottom: 4 },
  input: { fontSize: 11, color: colors.ink, marginBottom: 2 },
  note: { fontSize: 11, color: colors.muted, marginTop: 2 },
  block: { marginTop: space.m },
  h: { fontSize: font.s, fontWeight: '700', color: colors.ink, marginBottom: 4 },
  tr: { flexDirection: 'row', paddingVertical: 3 },
  td: { flex: 1, fontSize: 11, color: colors.ink, fontVariant: ['tabular-nums'] },
  th: { color: colors.muted, fontWeight: '700' },
});
