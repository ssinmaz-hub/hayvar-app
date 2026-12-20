/** Ortak arayüz parçaları. */
import React from 'react';
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { DISCLAIMER_SHORT, formatMoney, maskAmount, type Currency } from '@hayvar/core';
import { colors, font, radius, series, space } from '../theme';

export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <View style={s.sectionRow}>
      <Text style={s.section}>{children}</Text>
      {right}
    </View>
  );
}

export function Row({ left, right, sub, tone }: { left: string; right: string; sub?: string; tone?: 'up' | 'down' | 'muted' }) {
  return (
    <View style={s.row}>
      <View style={{ flex: 1 }}>
        <Text style={s.rowLeft}>{left}</Text>
        {sub ? <Text style={s.rowSub}>{sub}</Text> : null}
      </View>
      <Text style={[s.rowRight, tone ? { color: tone === 'muted' ? colors.muted : colors[tone] } : null]}>{right}</Text>
    </View>
  );
}

/** Tutar: gizlilik modunda maskelenir. Ekran okuyucuya da gizli okunur. */
export function Amount({ value, currency, hidden, style }: { value: number; currency: Currency; hidden: boolean; style?: object }) {
  const text = hidden ? maskAmount(value, currency, 'hidden') : formatMoney(value, currency);
  return <Text style={style} accessibilityLabel={hidden ? 'Tutar gizli' : text}>{text}</Text>;
}

export function Segmented<T extends string>({ value, options, onChange }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void;
}) {
  return (
    <View style={s.seg}>
      {options.map((o) => (
        <Pressable key={o.value} onPress={() => onChange(o.value)} style={[s.segItem, o.value === value && s.segActive]}
          accessibilityRole="button" accessibilityState={{ selected: o.value === value }}>
          <Text style={[s.segText, o.value === value && s.segTextActive]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Chip({ label, onPress, active }: { label: string; onPress?: () => void; active?: boolean }) {
  return (
    <Pressable onPress={onPress} style={[s.chip, active && { backgroundColor: colors.accent }]} accessibilityRole="button">
      <Text style={[s.chipText, active && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  );
}

export function AllocationBar({ slices }: { slices: { label: string; weight: number }[] }) {
  return (
    <View>
      <View style={s.bar} accessibilityLabel={slices.map((x) => `${x.label} yüzde ${Math.round(x.weight * 100)}`).join(', ')}>
        {slices.map((x, i) => (
          <View key={x.label} style={{ flex: Math.max(x.weight, 0.001), backgroundColor: series[i % series.length] }} />
        ))}
      </View>
    </View>
  );
}

export function Legend({ items }: { items: { label: string; value: string }[] }) {
  return (
    <View style={s.legend}>
      {items.map((x, i) => (
        <View key={x.label} style={s.legendItem}>
          <View style={[s.dot, { backgroundColor: series[i % series.length] }]} />
          <Text style={s.legendText}>{x.label} {x.value}</Text>
        </View>
      ))}
    </View>
  );
}

export function Notice({ text, tone = 'warn' }: { text: string; tone?: 'warn' | 'info' }) {
  return (
    <View style={[s.notice, tone === 'info' && { backgroundColor: colors.chip }]}>
      <Text style={[s.noticeText, tone === 'info' && { color: colors.ink }]}>{text}</Text>
    </View>
  );
}

export function Disclaimer({ text = DISCLAIMER_SHORT }: { text?: string }) {
  return <Text style={s.disclaimer}>{text}</Text>;
}

export const s = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: radius.l, padding: space.l, marginBottom: space.m, borderWidth: 1, borderColor: colors.line },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.s },
  section: { fontSize: font.l, fontWeight: '700', color: colors.ink },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.s, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rowLeft: { fontSize: font.m, color: colors.ink, fontWeight: '600' },
  rowSub: { fontSize: font.s, color: colors.muted, marginTop: 2 },
  rowRight: { fontSize: font.m, color: colors.ink, fontVariant: ['tabular-nums'], fontWeight: '600' },
  seg: { flexDirection: 'row', backgroundColor: colors.chip, borderRadius: radius.s, padding: 2 },
  segItem: { paddingHorizontal: space.m, paddingVertical: 6, borderRadius: radius.s - 2 },
  segActive: { backgroundColor: colors.card },
  segText: { fontSize: font.s, color: colors.muted, fontWeight: '600' },
  segTextActive: { color: colors.ink },
  chip: { backgroundColor: colors.chip, borderRadius: 999, paddingHorizontal: space.m, paddingVertical: 6, marginRight: space.s, marginBottom: space.s },
  chipText: { fontSize: font.s, color: colors.ink, fontWeight: '600' },
  bar: { flexDirection: 'row', height: 12, borderRadius: 6, overflow: 'hidden', marginVertical: space.s },
  legend: { flexDirection: 'row', flexWrap: 'wrap' },
  legendItem: { flexDirection: 'row', alignItems: 'center', marginRight: space.m, marginBottom: 4 },
  dot: { width: 8, height: 8, borderRadius: 4, marginRight: 4 },
  legendText: { fontSize: font.s, color: colors.muted },
  notice: { backgroundColor: colors.warnBg, borderRadius: radius.s, padding: space.m, marginBottom: space.m },
  noticeText: { fontSize: font.s, color: colors.warn },
  disclaimer: { fontSize: 11, color: colors.muted, textAlign: 'center', marginVertical: space.m },
});
