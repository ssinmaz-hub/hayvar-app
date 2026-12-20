/**
 * BIST temettü listesi: son 5 yılın temettüleri (tutar, ödeme öncesi fiyat, yıllık verim) ve son 3 yılın
 * FAVÖK (üstte) / net dönem kârı (altta). Yıllık verim, o yıldaki temettü verimlerinin ortalamasıdır.
 * Finansal hücrelerin rengi yıllık değişimin yönünü gösterir (yeşil artış, kırmızı düşüş).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  cellTone, compactMoney, compactUsd, qChange, qTone, type QMetric, type QuarterlyBlock, FeatureLockedError, formatMoney, formatPercent, formatTRDate, formatTRNumber,
  sortDividendRows, trendTint, type DividendList, type DividendRow, type DividendSort, type FinCell, type TrendBasis,
} from '@hayvar/core';
import { DividendDetail } from './DividendDetail';
import { Card, Chip, Disclaimer, Notice, Segmented } from '../components/ui';
import { colors, font, radius, space } from '../theme';
import { providers } from '../services/data';
import { log } from '../services/logger';

const W = { sym: 132, year: 118, fin: 176, qtr: 196, ytd: 214 };
const SORTS: { key: DividendSort; label: string }[] = [
  { key: 'avg', label: '5 yıl ortalama verim' }, { key: 'last', label: 'Son yıl verimi' },
  { key: 'years', label: 'Düzenli ödeyenler' }, { key: 'name', label: 'Koda göre' },
];

export function DividendsScreen() {
  const [list, setList] = useState<DividendList | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'locked' | 'error' | 'empty'>('loading');
  const [sort, setSort] = useState<DividendSort>('avg');
  const [basis, setBasis] = useState<TrendBasis>('usd');
  const [selected, setSelected] = useState<string | null>(null);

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

  const qYear = list?.rows[0]?.quarterly.year ?? new Date().getFullYear();
  // Çoğu şirketin açıkladığı çeyrek sayısına göre: 9 aylık ya da yıllık toplam
  const nRep = useMemo(() => { const c = (list?.rows ?? []).map((r) => r.quarterly.reported.length); return c.length ? Math.max(...c) : 0; }, [list]);
  const ytdHead = nRep >= 4 ? `${qYear} yıllık toplam` : `${qYear} ${nRep * 3} aylık toplam`;
  const rows = useMemo(() => (list ? sortDividendRows(list.rows, sort) : []), [list, sort]);
  const finYears = useMemo(() => {
    const ys = new Set<number>();
    list?.rows.forEach((r) => r.financials.forEach((c) => ys.add(c.year)));
    return [...ys].sort();
  }, [list]);

  const detail = selected && list ? list.rows.find((x) => x.symbol === selected) : null;
  if (detail && list) return <DividendDetail r={detail} onBack={() => setSelected(null)} disclaimer={list.disclaimer} />;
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
            {finYears.map((y) => <Text key={y} style={[st.head, { width: W.fin }]}>{y}{'\n'}FAVÖK / net kâr · önceki yıla göre</Text>)}
            {[1, 2, 3, 4].map((q) => <Text key={q} style={[st.head, st.headQ, { width: W.qtr }]}>{qYear} · {q}. çeyrek{'\n'}ciro / FAVÖK / net kâr</Text>)}
            <Text style={[st.head, st.headQ, { width: W.ytd }]}>{ytdHead}{'\n'}geçen yılın aynı dönemine göre</Text>
          </View>
          {rows.map((r) => <StockRow key={r.symbol} r={r} years={list.years} finYears={finYears} basis={basis} onOpen={() => setSelected(r.symbol)} />)}
        </View>
      </ScrollView>
      <Disclaimer text={list.disclaimer} />
      <Text style={st.note}>
        Dolar karşılıkları, her dönemin sonundaki (yıl sonu / çeyrek sonu) USD/TRY kuruyla hesaplanır ve dolar bazlı renk ölçütü bunları karşılaştırır. Çeyrek sütunları o yılın açıklanan çeyreklerini gösterir; yüzde, önceki yılın aynı çeyreğine göredir. Kaynak yalnızca son çeyrekleri verdiği için önceki yılın çeyreği yoksa değişim boş kalır; toplam sütununda geçen yılın aynı dönemi, yıllık değerden açıklanmamış çeyrek çıkarılarak bulunur. Temettü satırında "KAP" yazıyorsa o ödeme Yahoo'da yoktu ve KAP kâr payı bildirimlerinden eklendi (tutar bedelsiz bölünmelere göre düzeltilmiştir). Yıllık verim = o yıldaki her temettünün (hisse başı brüt tutar ÷ ödeme öncesi son kapanış) ortalaması. 5 yıl ortalaması,
        temettü dağıtılmayan yılları %0 sayar. Fiyat ve tutarlar bedelsiz bölünmeye göre düzeltilmiş seridir. Finansal tutarlar
        şirketin raporlama para birimindedir; bankalarda FAVÖK gösterilmez.
      </Text>
    </ScrollView>
  );
}

function StockRow({ r, years, finYears, basis, onOpen }: { r: DividendRow; years: number[]; finYears: number[]; basis: TrendBasis; onOpen: () => void }) {
  return (
    <View style={st.row}>
      <View style={[st.cell, { width: W.sym }]}>
        <Pressable onPress={onOpen} accessibilityRole="link" accessibilityLabel={`${r.symbol} grafik sayfasını aç`}>
          <Text style={[st.symbol, st.link]}>{r.symbol} ›</Text>
        </Pressable>
        <Text style={st.name} numberOfLines={2}>{r.name ?? ''}</Text>
        {r.price !== null ? <Text style={st.lastPrice}>Son fiyat {formatMoney(r.price, 'TRY', { decimals: 2 })}</Text> : null}
        <Text style={st.meta}>{r.paidYears}/{years.length} yıl · ort. {formatPercent(r.avgYield)}</Text>
        {!r.kapChecked && r.lastPaidYear !== null && r.lastPaidYear < years[years.length - 1]! - 1
          ? <Text style={st.warnMeta}>Kaynakta son temettü kaydı {r.lastPaidYear}; sonrası eksik olabilir</Text> : null}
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
                    {p.source === 'kap' ? 'KAP · ' : ''}{formatMoney(p.amount, 'TRY', { decimals: 2 })}{p.price ? ` @ ${formatTRNumber(p.price, { decimals: 2 })}` : ''}
                  </Text>
                ))}
                {d.payments.length > 1 ? <Text style={st.meta}>{d.payments.length} temettü, ortalama</Text> : null}
                {y === years[years.length - 1] && r.price !== null ? <Text style={st.lastPrice}>güncel fiyat {formatTRNumber(r.price, { decimals: 2 })}{r.priceDay ? ` (${formatTRDate(r.priceDay)})` : ''}</Text> : null}
              </>
            ) : (
              <>
                <Text style={st.none}>{d?.kap === 'none' ? 'dağıtılmadı' : 'kayıt yok'}</Text>
                {d?.kap ? <Text style={[st.meta, { textAlign: 'center' }]}>{d.kap === 'none' ? 'KAP: kâr payı dağıtılmayacak' : 'KAP\'ta bildirim yok'}</Text> : null}
                {y === years[years.length - 1] && r.price !== null ? <Text style={[st.lastPrice, { textAlign: 'center' }]}>güncel fiyat {formatTRNumber(r.price, { decimals: 2 })}</Text> : null}
              </>
            )}
          </View>
        );
      })}
      {finYears.map((y) => <FinCellView key={y} c={r.financials.find((x) => x.year === y)} currency={r.currency} basis={basis} />)}
      {r.quarterly.quarters.map((c) => <QuarterCellView key={c.q} c={c} currency={r.currency} basis={basis} />)}
      <YtdCellView b={r.quarterly} currency={r.currency} basis={basis} />
    </View>
  );
}

const arrow = (v: number | null) => (v === null ? '' : v > 0 ? '▲' : v < 0 ? '▼' : '▬');
const pct = (v: number | null) => (v === null ? '' : formatPercent(Math.abs(v), { decimals: 0 }));   // yön ok işaretinde
const chg = (v: number | null) => (v === null ? '' : ` ${arrow(v)} ${pct(v)}`);

/** Bir kalem: üstte raporlama para biriminde tutar ve önceki döneme göre değişim, altında dönem sonu kuruyla dolar karşılığı. */
function MetricBlock({ label, m, currency, color, first }: { label: string; m: QMetric | null; currency: string; color: string; first: boolean }) {
  return (
    <View style={first ? undefined : st.finBottom}>
      <Text style={[st.fin, { color }]}>{label} {m ? compactMoney(m.value, currency) : '–'}{m ? chg(m.changeNominal) : ''}</Text>
      {m && currency !== 'USD' ? (
        <Text style={[st.usd, { color }]}>{m.usd === null ? '$ –' : compactUsd(m.usd)}{chg(m.changeUsd)}</Text>
      ) : null}
    </View>
  );
}

function FinCellView({ c, currency, basis }: { c: FinCell | undefined; currency: string; basis: TrendBasis }) {
  if (!c) return <View style={[st.cell, { width: W.fin }]}><Text style={st.none}>–</Text></View>;
  const tint = trendTint(cellTone(c, basis));
  return (
    <View style={[st.cell, { width: W.fin, backgroundColor: tint.bg }]} accessibilityLabel={`${c.year}: ${tint.label}`}>
      <MetricBlock label="FAVÖK" m={c.ebitda} currency={currency} color={tint.fg} first />
      <MetricBlock label="Net kâr" m={c.netIncome} currency={currency} color={tint.fg} first={false} />
    </View>
  );
}

function QuarterCellView({ c, currency, basis }: { c: QuarterlyBlock['quarters'][number]; currency: string; basis: TrendBasis }) {
  if (!c.reported) return <View style={[st.cell, { width: W.qtr }]}><Text style={st.none}>açıklanmadı</Text></View>;
  const tint = trendTint(qTone(c, basis));
  const hasYoy = [c.revenue, c.ebitda, c.netIncome].some((m) => m && m.changeNominal !== null);
  return (
    <View style={[st.cell, { width: W.qtr, backgroundColor: tint.bg }]} accessibilityLabel={`${c.q}. çeyrek: ${tint.label}`}>
      <MetricBlock label="Ciro" m={c.revenue} currency={currency} color={tint.fg} first />
      <MetricBlock label="FAVÖK" m={c.ebitda} currency={currency} color={tint.fg} first={false} />
      <MetricBlock label="Net kâr" m={c.netIncome} currency={currency} color={tint.fg} first={false} />
      {!hasYoy ? <Text style={[st.meta, { color: tint.fg }]}>geçen yıl çeyreği yok</Text> : null}
    </View>
  );
}

function YtdCellView({ b, currency, basis }: { b: QuarterlyBlock; currency: string; basis: TrendBasis }) {
  const y = b.ytd;
  if (!b.reported.length || (!y.revenue && !y.ebitda && !y.netIncome)) {
    return <View style={[st.cell, { width: W.ytd }]}><Text style={st.none}>karşılaştırma yok</Text></View>;
  }
  const tint = trendTint(qTone(y, basis));
  return (
    <View style={[st.cell, { width: W.ytd, backgroundColor: tint.bg }]} accessibilityLabel={`${ytdTitle(b)}: ${tint.label}`}>
      <MetricBlock label="Ciro" m={y.revenue} currency={currency} color={tint.fg} first />
      <MetricBlock label="FAVÖK" m={y.ebitda} currency={currency} color={tint.fg} first={false} />
      <MetricBlock label="Net kâr" m={y.netIncome} currency={currency} color={tint.fg} first={false} />
      <Text style={[st.meta, { color: tint.fg }]}>geçen yıl aynı dönem: {y.revenue?.prev != null ? compactMoney(y.revenue.prev, currency) : '–'} ciro</Text>
    </View>
  );
}

/** 4 çeyrek açıklandıysa yıllık, değilse "9 aylık" gibi */
export function ytdTitle(b: QuarterlyBlock): string {
  const n = b.reported.length;
  return n >= 4 ? `${b.year} yıllık toplam` : `${b.year} ${n * 3} aylık toplam`;
}

const st = StyleSheet.create({
  headQ: { backgroundColor: '#DCEBF5' },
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
  link: { color: colors.accent, textDecorationLine: 'underline' },
  lastPrice: { fontSize: 11, fontWeight: '700', color: colors.ink, marginTop: 2 },
  name: { fontSize: 11, color: colors.muted },
  meta: { fontSize: 10, color: colors.muted, marginTop: 2 },
  yield: { fontSize: font.m, fontWeight: '800', color: colors.ink },
  pay: { fontSize: 11, color: colors.muted },
  none: { fontSize: font.m, color: colors.muted, textAlign: 'center' },
  fin: { fontSize: 12, fontWeight: '700' },
  usd: { fontSize: 11, fontWeight: '600', opacity: 0.85 },
  warnMeta: { fontSize: 10, color: colors.warn, marginTop: 2 },
  finBottom: { marginTop: space.xs, paddingTop: space.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(0,0,0,0.15)' },
  note: { fontSize: 11, color: colors.muted },
});
