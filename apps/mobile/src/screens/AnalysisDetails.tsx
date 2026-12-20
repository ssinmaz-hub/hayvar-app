/**
 * Model değeri (adil değer) ve finansal sağlık skoru — "nasıl hesaplandı" ayrıntısıyla.
 * Paylaşılan kart görselinin parçası değildir: model değeri bir tahmindir, kartta yer almaz.
 * Dil: ucuz/pahalı, hedef fiyat, potansiyel denmez; fark olgusal yazılır.
 */
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  analystSourceLine, differenceText, formatPrice, ratingRows, targetRows, type AnalystConsensus, formatTRDate, inputText, modelValueText, previousText, rangeText, ratingText, scoreText,
  type FairValue, type FairValueModel, type Health, type HealthCategory,
} from '@hayvar/core';
import { Card, SectionTitle } from '../components/ui';
import { colors, font, space } from '../theme';

export function FairValueDetails({ fv }: { fv: FairValue }) {
  const [open, setOpen] = useState<string | null>(null);
  const diff = differenceText(fv);
  const range = rangeText(fv);
  return (
    <Card>
      <SectionTitle>Model değeri · nasıl hesaplandı?</SectionTitle>
      <Text style={st.meta}>
        Fiyat {formatPrice(fv.price, fv.priceCurrency)} · {formatTRDate(fv.priceDay)}
        {fv.fiscalYear ? ` · ${fv.fiscalYear} yıllık raporu` : ''}
      </Text>
      {fv.value != null ? (
        <View style={st.hero}>
          <Text style={st.heroValue}>{formatPrice(fv.value, fv.priceCurrency)}</Text>
          <Text style={st.heroSub}>Modellerin medyanı{diff ? ` · ${diff}` : ''}</Text>
          {range ? <Text style={st.meta}>{range}</Text> : null}
        </View>
      ) : <Text style={st.note}>Model değeri hesaplanamadı.</Text>}

      {fv.models.map((m) => (
        <ModelRow key={m.key} m={m} ccy={fv.priceCurrency} open={open === m.key}
          onToggle={() => setOpen(open === m.key ? null : m.key)} />
      ))}

      {fv.assumptions.length ? (
        <View style={st.block}>
          <Text style={st.h}>Varsayımlar</Text>
          {fv.assumptions.map((a) => <Text key={a} style={st.note}>• {a}</Text>)}
        </View>
      ) : null}
      {fv.notes.length ? (
        <View style={st.block}>
          <Text style={st.h}>Notlar</Text>
          {fv.notes.map((n) => <Text key={n} style={st.note}>• {n}</Text>)}
        </View>
      ) : null}
      <Text style={st.meta}>Kaynak: {fv.source}.</Text>
    </Card>
  );
}

function ModelRow({ m, ccy, open, onToggle }: { m: FairValueModel; ccy: string; open: boolean; onToggle: () => void }) {
  const ok = m.status === 'ok' && m.value != null;
  return (
    <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }}
      accessibilityHint="Formülü, girdileri ve varsayımları gösterir" style={st.row}>
      <View style={st.rowHead}>
        <Text style={st.label}>{m.label}</Text>
        <Text style={[st.value, !ok && st.muted]}>{modelValueText(m, ccy)}</Text>
      </View>
      {m.sensitivity && !open ? (
        <Text style={st.meta}>İskonto ±1 puan: {formatPrice(m.sensitivity.rPlus1, ccy)} – {formatPrice(m.sensitivity.rMinus1, ccy)}</Text>
      ) : null}
      {!ok && m.note && !open ? <Text style={st.meta} numberOfLines={2}>{m.note}</Text> : null}
      {open ? (
        <View style={st.detail}>
          <Text style={st.formula}>{m.formula}</Text>
          {m.inputs.map((i, k) => <Text key={k} style={st.input}>{inputText(i)}</Text>)}
          {m.assumptions.map((a) => <Text key={a} style={st.input}>Varsayım: {a}</Text>)}
          {m.note ? <Text style={st.note}>{m.note}</Text> : null}
        </View>
      ) : null}
    </Pressable>
  );
}

export function HealthDetails({ h }: { h: Health }) {
  const [open, setOpen] = useState<string | null>(null);
  const prev = previousText(h);
  return (
    <Card>
      <SectionTitle>Finansal sağlık skoru</SectionTitle>
      {h.status === 'ok' ? (
        <View style={st.hero}>
          <Text style={st.heroValue}>{ratingText(h)} · {h.label}</Text>
          <Text style={st.heroSub}>FY{h.fiscalYear} · {h.checksUsed} kontrol{prev ? ` · ${prev}` : ''}</Text>
        </View>
      ) : <Text style={st.note}>Skor için yeterli veri yok.</Text>}

      {h.categories.map((c) => (
        <CategoryRow key={c.key} c={c} open={open === c.key} onToggle={() => setOpen(open === c.key ? null : c.key)} />
      ))}

      {h.highlights.length ? (
        <View style={st.block}>
          <Text style={st.h}>Öne çıkanlar</Text>
          {h.highlights.map((x) => (
            <Text key={x.text} style={st.note}>{x.kind === 'strength' ? '▲' : '▼'} {x.text}</Text>
          ))}
        </View>
      ) : h.locked.includes('pro_tips') ? <Text style={st.meta}>Güçlü ve zayıf yön özetleri planınızda yok.</Text> : null}
      {h.notes.length ? (
        <View style={st.block}>
          <Text style={st.h}>Notlar</Text>
          {h.notes.map((n) => <Text key={n} style={st.note}>• {n}</Text>)}
        </View>
      ) : null}
      <Text style={st.meta}>Her kontrol 0–100 puan; kategori ağırlıklı ortalaması 1–5 ölçeğine çevrilir. Kaynak: {h.source}.</Text>
    </Card>
  );
}

function CategoryRow({ c, open, onToggle }: { c: HealthCategory; open: boolean; onToggle: () => void }) {
  const pct = c.score == null ? 0 : Math.max(0, Math.min(100, c.score));
  return (
    <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }}
      accessibilityHint="Kontrolleri ve eşikleri gösterir" style={st.row}>
      <View style={st.rowHead}>
        <Text style={st.label}>{c.label} <Text style={st.weight}>· ağırlık %{Math.round(c.weight * 100)}</Text></Text>
        <Text style={[st.value, c.score == null && st.muted]}>{c.score == null ? 'Uygulanmadı' : `${scoreText(c.score)}/100`}</Text>
      </View>
      {c.score != null ? <View style={st.track}><View style={[st.fill, { width: `${pct}%` }]} /></View> : null}
      {open ? (
        <View style={st.detail}>
          {c.checks.length ? c.checks.map((x) => (
            <View key={x.key} style={{ marginBottom: 4 }}>
              <Text style={st.input}>
                <Text style={{ fontWeight: '700' }}>{x.label}</Text> · {x.text} · {x.score == null ? '–' : `${scoreText(x.score)} puan`}
              </Text>
              <Text style={st.meta}>{x.rule}{x.note ? ` · ${x.note}` : ''}</Text>
            </View>
          )) : <Text style={st.note}>Bu kategoride uygulanan kontrol yok.</Text>}
        </View>
      ) : null}
    </Pressable>
  );
}

/** Üçüncü taraf analist özeti: kaynak ve tarih başlıkta; Hayvar'ın görüşü değildir. */
export function AnalystDetails({ a }: { a: AnalystConsensus }) {
  const rows = ratingRows(a);
  const colorOf = { buy: colors.accent, hold: colors.muted, sell: colors.down } as const;
  const targets = targetRows(a);
  return (
    <Card>
      <SectionTitle>Analist görüşleri</SectionTitle>
      <Text style={st.meta}>{analystSourceLine(a)}</Text>
      <View style={[st.stack, { marginTop: space.s }]} accessibilityLabel={rows.map((r) => `${r.label} ${r.share}`).join(', ')}>
        {rows.map((r) => r.count > 0 ? (
          <View key={r.key} style={{ flex: r.count, backgroundColor: colorOf[r.key], height: 10 }} />
        ) : null)}
      </View>
      <View style={st.legend}>
        {rows.map((r) => (
          <Text key={r.key} style={st.input}>
            <Text style={{ color: colorOf[r.key], fontWeight: '800' }}>● </Text>{r.label} {r.share} ({r.count})
          </Text>
        ))}
      </View>
      {targets.length ? (
        <View style={st.block}>
          <Text style={st.h}>12 aylık fiyat beklentisi{a.target?.count ? ` · ${a.target.count} analist` : ''}</Text>
          {targets.map((t) => (
            <View key={t.label} style={st.tRow}>
              <Text style={[st.input, { width: 80 }]}>{t.label}</Text>
              <Text style={[st.input, { fontWeight: '700' }]}>{t.value}</Text>
              <Text style={[st.meta, { flex: 1, textAlign: 'right' }]}>{t.diff}</Text>
            </View>
          ))}
          {a.price != null ? <Text style={st.meta}>Son fiyat {formatPrice(a.price, a.priceCurrency)}{a.priceDay ? ` · ${formatTRDate(a.priceDay)}` : ''}</Text> : null}
        </View>
      ) : null}
      {a.notes.map((n) => <Text key={n} style={st.note}>• {n}</Text>)}
      <Text style={[st.meta, { marginTop: space.s }]}>{a.disclaimer}</Text>
    </Card>
  );
}

const st = StyleSheet.create({
  meta: { fontSize: 11, color: colors.muted, marginTop: 2 },
  hero: { marginVertical: space.s },
  heroValue: { fontSize: font.xl, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] },
  heroSub: { fontSize: font.s, color: colors.ink, marginTop: 2 },
  row: { paddingVertical: space.s, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  rowHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { fontSize: font.m, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  weight: { fontSize: 11, fontWeight: '400', color: colors.muted },
  value: { fontSize: font.m, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] },
  muted: { color: colors.muted, fontWeight: '600' },
  detail: { marginTop: space.s, backgroundColor: colors.bg, borderRadius: 8, padding: space.s },
  formula: { fontSize: font.s, fontWeight: '700', color: colors.ink, marginBottom: 4 },
  input: { fontSize: 11, color: colors.ink, marginBottom: 2 },
  note: { fontSize: 11, color: colors.muted, marginTop: 2 },
  block: { marginTop: space.m },
  h: { fontSize: font.s, fontWeight: '700', color: colors.ink, marginBottom: 4 },
  track: { height: 6, backgroundColor: colors.line, borderRadius: 3, marginTop: 4, overflow: 'hidden' },
  fill: { height: 6, backgroundColor: colors.accent },
  stack: { flexDirection: 'row', borderRadius: 5, overflow: 'hidden', backgroundColor: colors.line },
  legend: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  tRow: { flexDirection: 'row', alignItems: 'baseline', paddingVertical: 2 },
});
