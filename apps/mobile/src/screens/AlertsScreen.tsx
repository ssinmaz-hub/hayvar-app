/**
 * Akıllı alarmlar: çalan alarmlar ve kurulu kurallar.
 * TODO(alarm): Kural ekleme/düzenleme formu; değerlendirme sunucuda zamanlanmış görevle
 * çalışıp push bildirimi gönderecek (expo-notifications). Plan limitleri /api/me/entitlements'tan.
 */
import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { ALERT_FEATURE_KEY, ASSET_CLASS_LABEL, evaluateAlerts, formatPercent, formatTRDateTime, formatTRNumber, type AlertRule } from '@hayvar/core';
import { Card, Disclaimer, Row, SectionTitle } from '../components/ui';
import { colors, font, space } from '../theme';
import { summarize, type AppData } from '../services/data';

const KIND_LABEL: Record<AlertRule['kind'], string> = {
  price_above: 'Fiyat üstünde', price_below: 'Fiyat altında', pct_move: 'Günlük % hareket',
  earnings_date: 'Bilanço tarihi', dividend_date: 'Temettü / kupon tarihi', weight_drift: 'Ağırlık sapması',
  fx_threshold: 'Kur eşiği', rate_threshold: 'Faiz eşiği', max_drawdown: 'Zirveden düşüş',
};

function thresholdText(r: AlertRule): string {
  switch (r.kind) {
    case 'pct_move': case 'max_drawdown': return formatPercent(r.threshold);
    case 'weight_drift': return `±${formatTRNumber(r.threshold * 100, { decimals: 0 })} puan (hedef ${formatPercent(r.targetWeight ?? 0)})`;
    case 'earnings_date': case 'dividend_date': return `${r.threshold} gün önce`;
    case 'rate_threshold': return formatPercent(r.threshold, { decimals: 2 });
    case 'fx_threshold': return formatTRNumber(r.threshold, { decimals: 4 });
    default: return formatTRNumber(r.threshold);
  }
}

export function AlertsScreen({ data }: { data: AppData }) {
  const now = new Date().toISOString();
  const fired = useMemo(() => evaluateAlerts(data.alerts, {
    now, quotes: new Map(data.quotes.map((q) => [q.instrumentId, q])), names: data.names,
    fx: { USDTRY: data.fx.toTRY.USD, EURTRY: data.fx.toTRY.EUR }, rates: data.rates, events: data.events,
    summary: summarize(data, 'TRY'), history: data.history,
  }), [data]);

  return (
    <ScrollView contentContainerStyle={st.wrap}>
      <Card>
        <SectionTitle>Şu an tetiklenenler</SectionTitle>
        {fired.length === 0 ? <Text style={st.empty}>Tetiklenen alarm yok.</Text> : fired.map((e) => (
          <View key={e.ruleId} style={st.event}>
            <View style={[st.sev, { backgroundColor: e.severity === 'critical' ? colors.down : e.severity === 'warning' ? colors.warn : colors.accent }]} />
            <View style={{ flex: 1 }}>
              <Text style={st.title}>{e.title}</Text>
              <Text style={st.body}>{e.body}</Text>
            </View>
          </View>
        ))}
        <Text style={st.stamp}>Kontrol zamanı: {formatTRDateTime(now)}</Text>
      </Card>
      <Card>
        <SectionTitle>Kurulu alarmlar</SectionTitle>
        {data.alerts.map((r) => (
          <Row key={r.id} left={`${KIND_LABEL[r.kind]} · ${data.names.get(r.target) ?? ASSET_CLASS_LABEL[r.target as keyof typeof ASSET_CLASS_LABEL] ?? r.target}`}
            sub={`${thresholdText(r)} · özellik: ${ALERT_FEATURE_KEY[r.kind]}`}
            right={r.enabled ? 'Açık' : 'Kapalı'} tone={r.enabled ? 'up' : 'muted'} />
        ))}
      </Card>
      <Disclaimer text="Alarmlar bilgilendirme amaçlıdır; al/sat önerisi değildir." />
    </ScrollView>
  );
}

const st = StyleSheet.create({
  wrap: { padding: space.l, paddingBottom: 96 },
  empty: { color: colors.muted, fontSize: font.m },
  event: { flexDirection: 'row', paddingVertical: space.s },
  sev: { width: 4, borderRadius: 2, marginRight: space.m },
  title: { fontSize: font.m, fontWeight: '700', color: colors.ink },
  body: { fontSize: font.s, color: colors.muted, marginTop: 2 },
  stamp: { fontSize: 11, color: colors.muted, marginTop: space.s },
});
