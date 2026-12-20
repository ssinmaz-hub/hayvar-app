/**
 * Bağımlılıksız grafikler (yalnızca View): alan grafiği ve gruplu çubuk grafiği.
 * Web ve telefonda aynı çalışır; erişilebilirlik için her grafiğe özet metin verilir.
 */
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, font, space } from '../theme';

export interface Marker { x: number; label: string }

/** Alan grafiği: değerler soldan sağa; markers, x indeksine dikey çizgi koyar (ör. temettü günleri). */
export function AreaChart({ values, labels, markers = [], height = 150, color = colors.accent, summary }: {
  values: number[]; labels: [string, string]; markers?: Marker[]; height?: number; color?: string; summary: string;
}) {
  const [w, setW] = useState(0);
  if (values.length < 2) return <Text style={st.empty}>Grafik için yeterli veri yok.</Text>;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const cols = Math.max(2, Math.min(values.length, Math.floor(w / 3) || values.length));
  const step = values.length / cols;
  const colW = w / cols;
  const at = (i: number) => values[Math.min(values.length - 1, Math.floor(i * step))]!;
  return (
    <View accessible accessibilityLabel={summary}>
      <View style={[st.plot, { height }]} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        {w > 0 ? Array.from({ length: cols }, (_, i) => {
          const h = Math.max(2, ((at(i) - min) / span) * (height - 10) + 6);
          return <View key={i} style={{ position: 'absolute', left: i * colW, bottom: 0, width: colW + 0.5, height: h, backgroundColor: color, opacity: 0.35 }} />;
        }) : null}
        {w > 0 ? Array.from({ length: cols }, (_, i) => {
          const h = Math.max(2, ((at(i) - min) / span) * (height - 10) + 6);
          return <View key={`t${i}`} style={{ position: 'absolute', left: i * colW, bottom: h - 2, width: colW + 0.5, height: 2, backgroundColor: color }} />;
        }) : null}
        {w > 0 ? markers.map((m, i) => (
          <View key={i} style={{ position: 'absolute', left: (m.x / (values.length - 1)) * (w - 2), bottom: 0, top: 0, width: 2, backgroundColor: colors.warn, opacity: 0.8 }} />
        )) : null}
      </View>
      <View style={st.axis}>
        <Text style={st.axisText}>{labels[0]}</Text>
        <Text style={st.axisText}>en düşük {fmt(min)} · en yüksek {fmt(max)}</Text>
        <Text style={st.axisText}>{labels[1]}</Text>
      </View>
    </View>
  );
}

const fmt = (v: number) => v.toLocaleString('tr-TR', { maximumFractionDigits: 2 });

export interface BarSeries { name: string; color: string; values: (number | null)[] }

/** Gruplu çubuklar: her kategori için seri başına bir çubuk; negatifler sıfır çizgisinin altına iner. */
export function BarChart({ categories, series, format, height = 130, summary }: {
  categories: string[]; series: BarSeries[]; format: (v: number) => string; height?: number; summary: string;
}) {
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  if (!all.length) return <Text style={st.empty}>Veri yok.</Text>;
  const top = Math.max(0, ...all), bot = Math.min(0, ...all), span = top - bot || 1;
  const zeroY = (top / span) * height;
  return (
    <View accessible accessibilityLabel={summary}>
      <View style={st.legend}>
        {series.map((s) => (
          <View key={s.name} style={st.legendItem}><View style={[st.dot, { backgroundColor: s.color }]} /><Text style={st.axisText}>{s.name}</Text></View>
        ))}
      </View>
      <View style={st.barsRow}>
        {categories.map((c, ci) => (
          <View key={c} style={st.barGroup}>
            <View style={{ height, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center', gap: 3 }}>
              {series.map((s) => {
                const v = s.values[ci] ?? null;
                if (v === null) return <View key={s.name} style={{ width: 16 }} />;
                const h = Math.max(1, (Math.abs(v) / span) * height);
                const y = v >= 0 ? zeroY - h : zeroY;
                return (
                  <View key={s.name} style={{ width: 16, height }}>
                    <View style={{ position: 'absolute', top: y, height: h, width: 16, backgroundColor: s.color, borderRadius: 2 }} />
                  </View>
                );
              })}
            </View>
            <View style={st.valRow}>
              {series.map((s) => <Text key={s.name} style={[st.val, { color: s.color }]}>{s.values[ci] == null ? '–' : format(s.values[ci] as number)}</Text>)}
            </View>
            <Text style={st.cat}>{c}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  plot: { backgroundColor: colors.bg, borderRadius: 6, overflow: 'hidden', width: '100%' },
  axis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.xs },
  axisText: { fontSize: 11, color: colors.muted },
  empty: { fontSize: font.s, color: colors.muted },
  legend: { flexDirection: 'row', gap: space.m, marginBottom: space.s, flexWrap: 'wrap' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dot: { width: 10, height: 10, borderRadius: 2 },
  barsRow: { flexDirection: 'row', gap: space.s },
  barGroup: { flex: 1, minWidth: 64, alignItems: 'center' },
  valRow: { flexDirection: 'row', gap: 2, marginTop: 2, justifyContent: 'center' },
  val: { fontSize: 10, fontWeight: '700' },
  cat: { fontSize: 11, color: colors.muted, marginTop: 2, textAlign: 'center' },
});
