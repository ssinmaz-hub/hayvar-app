/**
 * Birleşik portföy & net değer: tüm varlık ve borçlar tek para biriminde (TL / USD).
 * Tek ekranda: net değer, dağılım, varlıklar (maliyet bazlı, reel ve kur etkili getiri),
 * borçlar, ücret/vergi özeti ve veri uyarıları.
 */
import React, { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  DATA_DELAY_NOTE, formatPercent, formatTRDateTime, maskAmount, formatMoney, TAX_DISCLAIMER, type ViewCurrency,
} from '@hayvar/core';
import { AllocationBar, Amount, Button, Card, Disclaimer, Legend, Notice, Row, SectionTitle, Segmented } from '../components/ui';
import { colors, font, space } from '../theme';
import { isMockMarket, summarize, type AppData } from '../services/data';

export function PortfolioScreen({ data, hidden, onToggleHidden, onRefresh, refreshing, onVerify, onStartOwn, onAddTransaction }: {
  data: AppData; hidden: boolean; onToggleHidden: () => void; onRefresh: () => void; refreshing: boolean;
  onVerify: (instrumentId: string) => void; onStartOwn: () => void; onAddTransaction: () => void;
}) {
  const [view, setView] = useState<ViewCurrency>('TRY');
  const s = useMemo(() => summarize(data, view), [data, view]);
  const money = (v: number) => (hidden ? maskAmount(v, view) : formatMoney(v, view));
  const tone = (x: number | null | undefined) => (x == null ? 'muted' : x >= 0 ? 'up' : 'down') as 'up' | 'down' | 'muted';

  return (
    <ScrollView contentContainerStyle={st.wrap} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
      {data.isSample ? (
        <Card>
          <Text style={st.sampleTitle}>Örnek portföy gösteriliyor</Text>
          <Text style={st.note}>Kendi işlemlerinizi ekleyin ya da aracı kurum dökümünüzü CSV olarak içe aktarın. Verileriniz yalnızca bu cihazda şifreli saklanır.</Text>
          <View style={st.actions}>
            <Button label="Kendi portföyümü başlat" onPress={onStartOwn} />
          </View>
        </Card>
      ) : null}
      {isMockMarket ? <Notice tone="info" text="Piyasa fiyatları örnek veridir (sunucu bağlı değil)." /> : null}
      {!data.isSample && data.portfolio.transactions.length === 0 && data.portfolio.cash.length === 0 ? (
        <Card>
          <Text style={st.sampleTitle}>Portföyünüz boş</Text>
          <Text style={st.note}>İlk işleminizi ekleyin veya CSV ile içe aktarın.</Text>
          <View style={st.actions}><Button label="İşlem ekle / içe aktar" onPress={onAddTransaction} /></View>
        </Card>
      ) : null}

      <Card>
        <View style={st.headRow}>
          <Text style={st.label}>Net değer</Text>
          <Segmented value={view} onChange={setView} options={[{ value: 'TRY', label: 'TL' }, { value: 'USD', label: 'USD' }]} />
        </View>
        <Pressable onPress={onToggleHidden} accessibilityRole="button" accessibilityHint="Tutarları göster veya gizle">
          <Amount value={s.netWorth} currency={view} hidden={hidden} style={st.big} />
          <Text style={st.hint}>{hidden ? 'Göstermek için dokunun' : 'Gizlemek için dokunun'}</Text>
        </Pressable>
        <View style={st.split}>
          <View><Text style={st.label}>Varlıklar</Text><Text style={st.mid}>{money(s.grossAssets)}</Text></View>
          <View><Text style={st.label}>Borçlar</Text><Text style={[st.mid, { color: colors.down }]}>{money(s.liabilities)}</Text></View>
          <View>
            <Text style={st.label}>Gerçekleşmemiş</Text>
            <Text style={[st.mid, { color: colors[tone(s.totals.unrealizedPnl) === 'muted' ? 'muted' : tone(s.totals.unrealizedPnl)] }]}>
              {s.totals.cost > 0 ? formatPercent(s.totals.unrealizedPnl / s.totals.cost, { sign: true }) : '–'}
            </Text>
          </View>
        </View>
        <Text style={st.stamp}>Veri zamanı: {formatTRDateTime(s.asOf)} · {DATA_DELAY_NOTE}</Text>
      </Card>

      {s.warnings.map((w) => <Notice key={w} text={w} />)}

      <Card>
        <SectionTitle>Dağılım</SectionTitle>
        <AllocationBar slices={s.allocation} />
        <Legend items={s.allocation.map((a) => ({ label: a.label, value: formatPercent(a.weight) }))} />
      </Card>

      <Card>
        <SectionTitle>Varlıklar</SectionTitle>
        {s.holdings.map((h) => {
          const parts = [`${formatPercent(h.weight)} ağırlık`];
          if (h.priceIsLastTrade) parts.unshift('son işlem fiyatıyla (güncel değil)');
          if (h.fxBreakdown) parts.push(`yerel ${formatPercent(h.fxBreakdown.localReturn, { sign: true })} · kur ${formatPercent(h.fxBreakdown.fxReturn, { sign: true })}`);
          if (h.realReturnPct != null) parts.push(`reel ${formatPercent(h.realReturnPct, { sign: true })}`);
          return (
            <Pressable key={h.instrument.id} onPress={() => onVerify(h.instrument.id)} accessibilityRole="button"
              accessibilityHint="Veride doğrulama kartını açar">
              <Row left={`${h.instrument.symbol} · ${money(h.marketValue)}`} sub={parts.join(' · ')}
                right={formatPercent(h.totalReturnPct, { sign: true })} tone={tone(h.totalReturnPct)} />
            </Pressable>
          );
        })}
        {s.cash.map((c) => (
          <Row key={c.item.id} left={`${c.item.name} · ${money(c.value)}`}
            sub={c.item.annualRate ? `yıllık ${formatPercent(c.item.annualRate)} · vade ${c.item.maturityDate ?? '–'}` : `${formatPercent(c.weight)} ağırlık`}
            right={c.item.currency} tone="muted" />
        ))}
        <Text style={st.note}>Getiri: maliyet bazlı, komisyon dahil, alınan temettü/kupon (stopaj sonrası) eklenmiş, saklama ücreti düşülmüştür.</Text>
      </Card>

      {data.portfolio.liabilities.length ? (
        <Card>
          <SectionTitle>Borçlar</SectionTitle>
          {data.portfolio.liabilities.map((l) => (
            <Row key={l.id} left={l.name}
              sub={[l.annualRate ? `yıllık ${formatPercent(l.annualRate)}` : null, l.nextPaymentDate ? `sonraki ödeme ${l.nextPaymentDate}` : null].filter(Boolean).join(' · ')}
              right={hidden ? maskAmount(l.outstanding, l.currency) : formatMoney(l.outstanding, l.currency)} tone="down" />
          ))}
        </Card>
      ) : null}

      <Card>
        <SectionTitle>Maliyet ve vergi</SectionTitle>
        <Row left="Komisyon" right={money(s.totals.commission)} tone="muted" />
        <Row left="Saklama / hesap ücretleri" right={money(s.totals.custody)} tone="muted" />
        <Row left="Kesilen stopaj" right={money(s.totals.taxWithheld)} tone="muted" />
        <Row left="Net temettü / kupon" right={money(s.totals.incomeNet)} tone="up" />
        <Row left="Gerçekleşen kâr/zarar" right={money(s.totals.realizedPnl)} tone={tone(s.totals.realizedPnl)} />
        <Text style={st.note}>{TAX_DISCLAIMER}</Text>
      </Card>

      <Disclaimer />
    </ScrollView>
  );
}

const st = StyleSheet.create({
  wrap: { padding: space.l, paddingBottom: 96 },
  headRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { fontSize: font.s, color: colors.muted },
  big: { fontSize: font.xxl, fontWeight: '800', color: colors.ink, marginTop: space.s, fontVariant: ['tabular-nums'] },
  hint: { fontSize: 11, color: colors.muted },
  split: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.l },
  mid: { fontSize: font.m, fontWeight: '700', color: colors.ink, marginTop: 2, fontVariant: ['tabular-nums'] },
  stamp: { fontSize: 11, color: colors.muted, marginTop: space.m },
  note: { fontSize: 11, color: colors.muted, marginTop: space.s },
  sampleTitle: { fontSize: font.m, fontWeight: '700', color: colors.ink },
  actions: { flexDirection: 'row', marginTop: space.m },
});
