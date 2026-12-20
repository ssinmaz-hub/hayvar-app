/**
 * İşlemler: tarih sırasına göre işlem listesi, düzenle/sil, yeni işlem, CSV içe/dışa aktarma.
 * Silme ve düzenleme çekirdek defterden geçer; geçmişi bozacak değişiklik (ör. satışı olan alışı silmek)
 * açıklamayla reddedilir.
 */
import React, { useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {
  deleteTransaction, emptyPortfolio, exportCsv, formatMoney, formatTRDate, formatTRNumber, LedgerError, maskAmount, TRADE_TYPES, TYPE_LABEL, utf8Encode,
  type Portfolio, type Transaction,
} from '@hayvar/core';
import { Button, Card, Notice, SectionTitle } from '../components/ui';
import { colors, font, space } from '../theme';
import type { PortfolioState } from '../services/data';
import { log } from '../services/logger';
import { TransactionForm } from './TransactionForm';
import { CsvImport } from './CsvImport';

type Mode = { kind: 'list' } | { kind: 'form'; editing?: Transaction } | { kind: 'import' };

export function TransactionsScreen({ pf, hidden }: { pf: PortfolioState; hidden: boolean }) {
  const [mode, setMode] = useState<Mode>({ kind: 'list' });
  const [msg, setMsg] = useState<{ text: string; tone: 'info' | 'warn' } | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  // Örnek portföy düzenlenmez: ilk değişiklik kullanıcının boş portföyünde başlar.
  const base: Portfolio = pf.isSample ? emptyPortfolio() : pf.portfolio;

  const groups = useMemo(() => {
    const byDate = new Map<string, Transaction[]>();
    [...pf.portfolio.transactions].sort((a, b) => b.date.localeCompare(a.date)).forEach((t) => {
      byDate.set(t.date, [...(byDate.get(t.date) ?? []), t]);
    });
    return [...byDate.entries()];
  }, [pf.portfolio.transactions]);
  const inst = useMemo(() => new Map(pf.portfolio.instruments.map((i) => [i.id, i])), [pf.portfolio.instruments]);

  if (mode.kind === 'form') {
    return <TransactionForm base={base} editing={mode.editing} onCancel={() => setMode({ kind: 'list' })}
      onSave={async (fn) => { await pf.apply(fn); setMsg({ text: mode.editing ? 'İşlem güncellendi.' : 'İşlem eklendi.', tone: 'info' }); setMode({ kind: 'list' }); }} />;
  }
  if (mode.kind === 'import') {
    return <CsvImport base={base} onCancel={() => setMode({ kind: 'list' })}
      onImported={async (next, summary) => { await pf.apply(() => next); setMsg({ text: summary, tone: 'info' }); setMode({ kind: 'list' }); }} />;
  }

  const remove = async (t: Transaction) => {
    setConfirmId(null);
    try {
      await pf.apply((p) => deleteTransaction(p, t.id));
      setMsg({ text: 'İşlem silindi.', tone: 'info' });
    } catch (e) {
      setMsg({ text: e instanceof LedgerError ? e.message : 'Silinemedi.', tone: 'warn' });
    }
  };

  const doExport = async () => {
    const csv = exportCsv(pf.portfolio);
    try {
      if (Platform.OS === 'web') {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = 'hayvar-islemler.csv'; a.click();
        return;
      }
      const f = new File(Paths.cache, 'hayvar-islemler.csv');
      if (f.exists) f.delete();
      f.write(utf8Encode(csv));
      await Sharing.shareAsync(f.uri, { mimeType: 'text/csv', dialogTitle: 'İşlemleri dışa aktar', UTI: 'public.comma-separated-values-text' });
    } catch (e) {
      log.warn('dışa aktarma başarısız', { message: String(e) });
      setMsg({ text: 'Dışa aktarılamadı.', tone: 'warn' });
    }
  };

  const describe = (t: Transaction) => {
    const ccy = t.currency;
    const money = (v: number) => (hidden ? maskAmount(v, ccy) : formatMoney(v, ccy));
    if (TRADE_TYPES.includes(t.type)) {
      const q = formatTRNumber(t.quantity ?? 0, { decimals: 6, minDecimals: 0 });
      return `${hidden ? '•••' : q} × ${hidden ? '•••' : formatMoney(t.price ?? 0, ccy)}${t.commission ? ` · kom. ${money(t.commission)}` : ''}`;
    }
    return money(t.amount ?? 0);
  };

  return (
    <ScrollView contentContainerStyle={st.wrap}>
      <Text style={st.h1}>İşlemler</Text>
      {pf.isSample ? <Notice tone="info" text="Örnek portföyün işlemleri gösteriliyor. Eklediğiniz ilk işlem ya da içe aktarım kendi (boş) portföyünüzü başlatır." /> : null}
      {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
      <View style={st.row}>
        <Button label="+ İşlem ekle" onPress={() => { setMsg(null); setMode({ kind: 'form' }); }} />
        <Button label="CSV içe aktar" kind="secondary" onPress={() => { setMsg(null); setMode({ kind: 'import' }); }} />
        {!pf.isSample && pf.portfolio.transactions.length ? <Button label="Dışa aktar" kind="secondary" onPress={doExport} /> : null}
      </View>

      {groups.length === 0 ? (
        <Card><Text style={st.muted}>Henüz işlem yok.</Text></Card>
      ) : groups.map(([date, list]) => (
        <Card key={date}>
          <SectionTitle>{formatTRDate(date)}</SectionTitle>
          {list.map((t) => {
            const i = inst.get(t.instrumentId);
            return (
              <View key={t.id} style={st.tx}>
                <View style={{ flex: 1 }}>
                  <Text style={st.txTitle}>{TYPE_LABEL[t.type]} · {i?.symbol ?? t.instrumentId}</Text>
                  <Text style={st.muted}>{describe(t)}{t.note ? ` · ${t.note}` : ''}</Text>
                </View>
                {!pf.isSample ? (
                  confirmId === t.id ? (
                    <View style={st.actions}>
                      <Button label="Sil" kind="danger" onPress={() => remove(t)} />
                      <Button label="Vazgeç" kind="secondary" onPress={() => setConfirmId(null)} />
                    </View>
                  ) : (
                    <View style={st.actions}>
                      <Button label="Düzenle" kind="secondary" onPress={() => { setMsg(null); setMode({ kind: 'form', editing: t }); }} />
                      <Button label="Sil" kind="secondary" onPress={() => setConfirmId(t.id)} />
                    </View>
                  )
                ) : null}
              </View>
            );
          })}
        </Card>
      ))}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  wrap: { padding: space.l, paddingBottom: 96 },
  h1: { fontSize: font.xl, fontWeight: '800', color: colors.ink, marginBottom: space.m },
  row: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: space.s },
  tx: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.s, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, flexWrap: 'wrap' },
  txTitle: { fontSize: font.m, fontWeight: '700', color: colors.ink },
  muted: { fontSize: font.s, color: colors.muted },
  actions: { flexDirection: 'row' },
});
