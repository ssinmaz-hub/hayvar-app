/**
 * Tek hisse sayfası: fiyat grafiği (temettü günleri işaretli), yıllık temettü verimi, yıllık FAVÖK / net kâr
 * ve açıklanan çeyrekler toplamının geçen yılın aynı dönemiyle karşılaştırması. Öneri içermez.
 */
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { compactMoney, compactUsd, formatMoney, formatPercent, formatTRDate, formatTRNumber, type DividendRow, type QMetric } from '@hayvar/core';
import { Card, Disclaimer, SectionTitle } from '../components/ui';
import { AreaChart, BarChart } from '../components/charts';
import { colors, font, radius, space } from '../theme';

const nm = (v: number | null, cur: string) => (v === null ? '–' : compactMoney(v, cur));

export function DividendDetail({ r, onBack, disclaimer }: { r: DividendRow; onBack: () => void; disclaimer: string }) {
  const prices = r.prices;
  const idx = (iso: string) => {            // temettü gününe en yakın haftalık nokta
    let k = 0;
    while (k < prices.length - 1 && prices[k]![0] < iso) k++;
    return k;
  };
  const markers = r.years.flatMap((y) => y.payments.map((p) => ({ x: idx(p.date), label: `${formatTRDate(p.date)} · ${formatMoney(p.amount, 'TRY', { decimals: 2 })}` })));
  const first = prices[0], last = prices[prices.length - 1];
  const chg = first && last ? last[1] / first[1] - 1 : null;

  const yields = r.years;
  const fin = r.financials;
  const ytd = r.quarterly.ytd;
  const ytdLabel = r.quarterly.reported.length >= 4 ? `${r.quarterly.year} yıllık` : `${r.quarterly.year} ${r.quarterly.reported.length * 3} ay`;
  const pair = (m: QMetric | null) => (m && m.prev !== null ? [m.prev, m.value] : null);

  return (
    <ScrollView contentContainerStyle={st.wrap}>
      <Pressable onPress={onBack} accessibilityRole="button"><Text style={st.back}>‹ Temettü listesine dön</Text></Pressable>
      <Card>
        <Text style={st.title}>{r.symbol}</Text>
        <Text style={st.sub}>{r.name}</Text>
        {r.price !== null ? (
          <Text style={st.price}>Son fiyat {formatMoney(r.price, 'TRY', { decimals: 2 })}{r.priceDay ? <Text style={st.sub}>  ({formatTRDate(r.priceDay)})</Text> : null}</Text>
        ) : null}
      </Card>

      <Card>
        <SectionTitle>Fiyat grafiği · son 5 yıl</SectionTitle>
        <AreaChart values={prices.map((p) => p[1])} markers={markers} labels={[first ? formatTRDate(first[0]) : '', last ? formatTRDate(last[0]) : '']}
          summary={`${r.symbol} haftalık kapanış fiyatı, ${prices.length} nokta`} />
        <Text style={st.hint}>
          Turuncu çizgiler temettü günleridir ({markers.length} adet).{chg !== null ? ` Dönem başından bu yana fiyat değişimi ${formatPercent(chg, { decimals: 0, sign: true })}.` : ''} Fiyatlar bedelsiz bölünmeye göre düzeltilmiştir.
        </Text>
      </Card>

      <Card>
        <SectionTitle>Yıllık temettü verimi</SectionTitle>
        <BarChart categories={yields.map((y) => String(y.year))}
          series={[{ name: 'Verim', color: colors.accent, values: yields.map((y) => y.yield) }]}
          format={(v) => formatPercent(v)} summary="Yıllık temettü verimi çubukları" />
        {yields.map((y) => y.payments.length ? (
          <Text key={y.year} style={st.line}>{y.year}: {y.payments.map((p) => `${formatMoney(p.amount, 'TRY', { decimals: 2 })} (${formatTRDate(p.date)}${p.price ? `, fiyat ${formatTRNumber(p.price, { decimals: 2 })}` : ''})`).join(' · ')}</Text>
        ) : <Text key={y.year} style={st.lineMuted}>{y.year}: temettü kaydı yok</Text>)}
      </Card>

      <Card>
        <SectionTitle>Yıllık FAVÖK ve net kâr ({r.currency})</SectionTitle>
        <BarChart categories={fin.map((c) => String(c.year))}
          series={[
            ...(r.ebitdaNote ? [] : [{ name: 'FAVÖK', color: '#2E8B57', values: fin.map((c) => c.ebitda?.value ?? null) }]),
            { name: 'Net kâr', color: '#E07A1F', values: fin.map((c) => c.netIncome?.value ?? null) },
          ]}
          format={(v) => compactMoney(v, r.currency)} summary="Yıllık FAVÖK ve net kâr çubukları" />
        {fin.map((c) => (
          <Text key={c.year} style={st.line}>
            {c.year}: net kâr {nm(c.netIncome?.value ?? null, r.currency)}{c.netIncome?.changeNominal != null ? ` (önceki yıla göre ${formatPercent(c.netIncome.changeNominal, { decimals: 0, sign: true })})` : ''}
            {c.netIncome?.usd != null ? ` · ${compactUsd(c.netIncome.usd)}` : ''}
          </Text>
        ))}
        {r.ebitdaNote ? <Text style={st.hint}>{r.ebitdaNote}</Text> : null}
      </Card>

      <Card>
        <SectionTitle>{ytdLabel} toplam · geçen yılın aynı dönemiyle</SectionTitle>
        {[['Ciro', ytd.revenue], ['FAVÖK', ytd.ebitda], ['Net kâr', ytd.netIncome]].map(([label, m]) => {
          const p = pair(m as QMetric | null);
          return (
            <View key={label as string} style={{ marginBottom: space.m }}>
              <Text style={st.line}>{label as string}</Text>
              {p ? (
                <BarChart categories={['']} height={60}
                  series={[{ name: 'Geçen yıl', color: '#8FA3B5', values: [p[0]!] }, { name: ytdLabel, color: colors.accent, values: [p[1]!] }]}
                  format={(v) => compactMoney(v, r.currency)} summary={`${label as string} karşılaştırma`} />
              ) : <Text style={st.lineMuted}>karşılaştırma yok</Text>}
            </View>
          );
        })}
      </Card>
      <Disclaimer text={disclaimer} />
    </ScrollView>
  );
}

const st = StyleSheet.create({
  wrap: { padding: space.l, gap: space.m },
  back: { color: colors.accent, fontWeight: '700', fontSize: font.m },
  title: { fontSize: font.xl, fontWeight: '800', color: colors.ink },
  sub: { fontSize: font.s, color: colors.muted },
  price: { fontSize: font.l, fontWeight: '800', color: colors.ink, marginTop: space.s },
  hint: { fontSize: 11, color: colors.muted, marginTop: space.s },
  line: { fontSize: font.s, color: colors.ink, marginTop: space.xs },
  lineMuted: { fontSize: font.s, color: colors.muted, marginTop: space.xs },
});
