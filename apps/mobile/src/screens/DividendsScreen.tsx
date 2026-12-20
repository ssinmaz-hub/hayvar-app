/**
 * BIST temettü listesi: son 5 yılın temettüleri (tutar, ödeme öncesi fiyat, yıllık verim) ve son 3 yılın
 * FAVÖK (üstte) / net dönem kârı (altta). Yıllık verim, o yıldaki temettü verimlerinin ortalamasıdır.
 * Finansal hücrelerin rengi yıllık değişimin yönünü gösterir (yeşil artış, kırmızı düşüş).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  cellTone, compactMoney, FeatureLockedError, formatMoney, formatPercent, formatTRDate, formatTRNumber,
  sortDividendRows, trendTint, type DividendList, type DividendRow, type DividendSort, type FinCell, type TrendBasis,
} from '@hayvar/core';
import { Card, Chip, Disclaimer, Notice, Segmented } from '../components/ui';
import { colors, font, radius, space } from '../theme';
import { providers } from '../services/data';
import { log } from '../services/logger';

const W = { sym: 132, year: 118, fin: 128 };
const SORTS: { key: DividendSort; label: string }[] = [
  { key: 'avg', label: '5 yıl ortalama verim' }, { key: 'last', label: 'Son yıl verimi' },
  { key: 'years', label: 'Düzenli ödeyenler' }, { key: 'name', label: 'Koda göre' },
];

export function DividendsScreen() {
  const [list, setList] = useState<DividendList | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'locked' | 'error' | 'empty'>('loading');
  const [sort, setSort] = useState<DividendSort>('avg');
  const [basis, setBasis] = useState<TrendBasis>('usd');

  useEffect(() => {
    let alive = true;
    providers.fundamentals.getDividendList()
      .then((d) => { if (alive) { setList(d); setState(d && d.rows.length ? 'ok' : 'empty'); } })
      .catch((e) => {
        if (!alive) return;
        if (e instanceof FeatureLockedError) setState('locked');
        else { log.warn('temettü listesi alınamadı', { message: String(e) }); setState('error'); }
      });
    return () => { alive = false; };
  }, []);

  const rows = useMemo(() => (list ? sortDividendRows(list.rows, sort) : []), [list, sort]);
  const finYears = useMemo(() => {
    const ys = new Set<number>();
    list?.rows.forEach((r) => r.financials.forEach((c) => ys.add(c.year)));
    return [...ys].sort();
  }, [list]);

  if (state === 'loading') return <View style={st.center}><ActivityIndicator /></View>;
  if (state === 'locked') return <View style={st.pad}><Notice text="Temettü listesi mevcut planınızda yok." /></View>;
  if (state !== 'ok' || !list) {
    return <View style={st.pad}><Notice text={state === 'error' ? 'Temettü listesi yüklenemedi. Bağlantınızı kontrol edip tekrar deneyin.' : 'Gösterilecek temettü verisi yok.'} /></View>;
  }

  return (
    <ScrollView contentContainerStyle={st.wrap}>
      <Card>
        <Text style={st.title}>Borsa İstanbul temettü geçmişi</Text>
        <Text style={st.sub}>{rows.length} hisse · son 5 yılda en az bir temettü dağıtanlar · veri tarihi {formatTRDate(list.asOf)} · kaynak: {list.source}</Text>
        <Text style={st.lab}>Sırala</Text>
        <View style={st.chips}>{SORTS.map((s) => <Chip key={s.key} label={s.label} active={sort === s.key} onPress={() => setSort(s.key)} />)}</View>
        <Text style={st.lab}>Renk ölçütü (FAVÖK ve net kâr)</Text>
        <Segmented value={basis} onChange={setBasis}
          options={[{ value: 'usd', label: 'Dolar bazlı' }, { value: 'nominal', label: 'Nominal (TL)' }]} />
        <Text style={st.hint}>
          {basis === 'usd'
            ? 'Tutarlar dolara çevrilip önceki yılla karşılaştırılır; böylece enflasyonla şişen TL artışları yeşil görünmez.'
            : 'Raporlanan para birimindeki tutarlar önceki yılla karşılaştırılır; yüksek enflasyonda TL artışı gerçek büyüme anlamına gelmeyebilir.'}
        </Text>
        <View style={st.legend}>
          {[1, 0.4, 0, -0.4, -1].map((t) => { const c = trendTint(t); return (
            <View key={t} style={[st.legendBox, { backgroundColor: c.bg }]}><Text style={[st.legendText, { color: c.fg }]}>{t > 0 ? (t === 1 ? 'güçlü artış' : 'artış') : t === 0 ? 'karışık' : (t === -1 ? 'güçlü düşüş' : 'düşüş')}</Text></View>
          ); })}
        </View>
      </Card>

      <ScrollView horizontal showsHorizontalScrollIndicator>
        <View>
          <View style={st.headRow}>
            <Text style={[st.head, { width: W.sym }]}>Hisse</Text>
            {list.years.map((y) => <Text key={y} style={[st.head, { width: W.year }]}>{y}{y === Number(list.asOf.slice(0, 4)) ? ' (yıl içi)' : ''}{'\n'}temettü · verim</Text>)}
            {finYears.map((y) => <Text key={y} style={[st.head, { width: W.fin }]}>{y}{'\n'}FAVÖK / net kâr</Text>)}
          </View>
          {rows.map((r) => <StockRow key={r.symbol} r={r} years={list.years} finYears={finYears} basis={basis} />)}
        </View>
      </ScrollView>
      <Disclaimer text={list.disclaimer} />
      <Text style={st.note}>
        Yıllık verim = o yıldaki her temettünün (hisse başı brüt tutar ÷ ödeme öncesi son kapanış) ortalaması. 5 yıl ortalaması,
        temettü dağıtılmayan yılları %0 sayar. Fiyat ve tutarlar bedelsiz bölünmeye göre düzeltilmiş seridir. Finansal tutarlar
        şirketin raporlama para birimindedir; bankalarda FAVÖK gösterilmez.
      </Text>
    </ScrollView>
  );
}

function StockRow({ r, years, finYears, basis }: { r: DividendRow; years: number[]; finYears: number[]; basis: TrendBasis }) {
  return (
    <View style={st.row}>
      <View style={[st.cell, { width: W.sym }]}>
        <Text style={st.symbol}>{r.symbol}</Text>
        <Text style={st.name} numberOfLines={2}>{r.name ?? ''}</Text>
        <Text style={st.meta}>{r.paidYears}/{years.length} yıl · ort. {formatPercent(r.avgYield)}</Text>
      </View>
      {years.map((y) => {
        const d = r.years.find((x) => x.year === y);
        return (
          <View key={y} style={[st.cell, { width: W.year }]}>
            {d && d.payments.length ? (
              <>
                <Text style={st.yield}>{formatPercent(d.yield)}</Text>
                {d.payments.map((p) => (
                  <Text key={p.date} style={st.pay}>
                    {formatMoney(p.amount, 'TRY', { decimals: 2 })}{p.price ? ` @ ${formatTRNumber(p.price, { decimals: 2 })}` : ''}
                  </Text>
                ))}
                {d.payments.length > 1 ? <Text style={st.meta}>{d.payments.length} temettü, ortalama</Text> : null}
              </>
            ) : <Text style={st.none}>–</Text>}
          </View>
        );
      })}
      {finYears.map((y) => <FinCellView key={y} c={r.financials.find((x) => x.year === y)} currency={r.currency} basis={basis} />)}
    </View>
  );
}

function FinCellView({ c, currency, basis }: { c: FinCell | undefined; currency: string; basis: TrendBasis }) {
  if (!c) return <View style={[st.cell, { width: W.fin }]}><Text style={st.none}>–</Text></View>;
  const tint = trendTint(cellTone(c, basis));
  const chg = (v: number | null | undefined) => (v === null || v === undefined ? '' : v > 0 ? ' ▲' : v < 0 ? ' ▼' : ' ▬');
  const m = (x: typeof c.ebitda) => (x ? x.value : null);
  const dir = (x: typeof c.ebitda) => (x ? (basis === 'usd' ? x.changeUsd : x.changeNominal) : null);
  return (
    <View style={[st.cell, { width: W.fin, backgroundColor: tint.bg }]} accessibilityLabel={`${c.year}: ${tint.label}`}>
      <Text style={[st.fin, { color: tint.fg }]}>{m(c.ebitda) === null ? 'FAVÖK –' : `${compactMoney(m(c.ebitda)!, currency)}${chg(dir(c.ebitda))}`}</Text>
      <Text style={[st.fin, st.finBottom, { color: tint.fg }]}>{m(c.netIncome) === null ? 'Net kâr –' : `${compactMoney(m(c.netIncome)!, currency)}${chg(dir(c.netIncome))}`}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { padding: space.l, gap: space.m },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pad: { padding: space.l },
  title: { fontSize: font.l, fontWeight: '800', color: colors.ink },
  sub: { fontSize: font.s, color: colors.muted, marginTop: space.xs, marginBottom: space.m },
  lab: { fontSize: font.s, fontWeight: '700', color: colors.muted, marginTop: space.s, marginBottom: space.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
  hint: { fontSize: font.s, color: colors.muted, marginTop: space.s },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.m },
  legendBox: { paddingHorizontal: space.s, paddingVertical: space.xs, borderRadius: radius.s, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  legendText: { fontSize: 11, fontWeight: '700' },
  headRow: { flexDirection: 'row', backgroundColor: colors.chip, borderTopLeftRadius: radius.s, borderTopRightRadius: radius.s },
  head: { fontSize: 11, fontWeight: '800', color: colors.ink, padding: space.s },
  row: { flexDirection: 'row', backgroundColor: colors.card, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  cell: { padding: space.s, justifyContent: 'center', borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line },
  symbol: { fontSize: font.m, fontWeight: '800', color: colors.ink },
  name: { fontSize: 11, color: colors.muted },
  meta: { fontSize: 10, color: colors.muted, marginTop: 2 },
  yield: { fontSize: font.m, fontWeight: '800', color: colors.ink },
  pay: { fontSize: 11, color: colors.muted },
  none: { fontSize: font.m, color: colors.muted, textAlign: 'center' },
  fin: { fontSize: 12, fontWeight: '700' },
  finBottom: { marginTop: space.xs, paddingTop: space.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(0,0,0,0.15)' },
  note: { fontSize: 11, color: colors.muted },
});
