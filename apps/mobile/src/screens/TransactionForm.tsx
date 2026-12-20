/**
 * İşlem ekleme / düzenleme formu.
 *  - Varlık: portföydekilerden seçilir ya da yeni varlık tanımlanır (sınıf ve para birimi ile).
 *  - Kur: işlem gününün USD/TRY (ve gerekiyorsa EUR/TRY) kuru otomatik doldurulur; elle düzeltilebilir.
 *  - Doğrulama alan bazında; kaydetmeden önce çekirdek defter tüm geçmişi kontrol eder
 *    (ör. eldekinden fazla satış).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  addTransaction, ASSET_CLASS_LABEL, draftToTransaction, ensureInstrument, entryInstrument, entryLabel, formatMoney, guessInstrument, instrumentId,
  LedgerError, TRADE_TYPES, TYPE_LABEL, updateTransaction, validateDraft,
  type AssetClass, type Currency, type DirectoryEntry, type FieldError, type Instrument, type Portfolio, type Transaction, type TransactionDraft, type TransactionType,
} from '@hayvar/core';
import { Button, Card, Chip, Field, Notice, SectionTitle } from '../components/ui';
import { DateField } from '../components/DateField';
import { colors, font, space } from '../theme';
import { providers } from '../services/data';
import { directory } from '../services/directory';
import { isoToInput, numToInput, parseInputDate, parseInputNumber, todayISO } from '../services/input';
import { log } from '../services/logger';

const FORM_TYPES: TransactionType[] = ['buy', 'sell', 'dividend', 'coupon', 'interest', 'tax_withheld', 'fee', 'custody_fee'];
const CLASSES: AssetClass[] = ['bist_equity', 'tefas_fund', 'us_etf', 'us_equity', 'gold', 'sukuk', 'bond', 'commodity'];
const defaultCurrency = (c: AssetClass): Currency => (c === 'us_etf' || c === 'us_equity' ? 'USD' : 'TRY');

export function TransactionForm({ base, editing, onSave, onCancel }: {
  base: Portfolio;
  editing?: Transaction;
  onSave: (next: (p: Portfolio) => Portfolio) => Promise<void>;
  onCancel: () => void;
}) {
  const editInst = editing ? base.instruments.find((i) => i.id === editing.instrumentId) : undefined;
  const [type, setType] = useState<TransactionType>(editing?.type ?? 'buy');
  const [instId, setInstId] = useState<string | null>(editing?.instrumentId ?? base.instruments[0]?.id ?? null);
  const [newMode, setNewMode] = useState(base.instruments.length === 0 && !editing);
  const [newSymbol, setNewSymbol] = useState('');
  const [newName, setNewName] = useState('');
  const [newClass, setNewClass] = useState<AssetClass>('bist_equity');
  const [newCcy, setNewCcy] = useState<Currency>('TRY');
  const [classTouched, setClassTouched] = useState(false);
  const [date, setDate] = useState(isoToInput(editing?.date ?? todayISO()));
  const [qty, setQty] = useState(numToInput(editing?.quantity));
  const [price, setPrice] = useState(numToInput(editing?.price));
  const [commission, setCommission] = useState(numToInput(editing?.commission));
  const [amount, setAmount] = useState(numToInput(editing?.amount));
  const [usdTry, setUsdTry] = useState(numToInput(editing?.usdTRY, 4));
  const [fxTry, setFxTry] = useState(numToInput(editing?.fxToTRY, 4));
  const [note, setNote] = useState(editing?.note ?? '');
  const [fxLoading, setFxLoading] = useState(false);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Sembol dizini: kod yazınca ad, ad yazınca kod önerilir; seçilen diğerini doldurur.
  const [suggestFor, setSuggestFor] = useState<'symbol' | 'name' | null>(null);
  const [nameAuto, setNameAuto] = useState(false);   // ad dizinden mi geldi (kod değişince güncellenir)
  const exact = newSymbol ? directory.bySymbol(newSymbol) : [];
  const listed = exact.length === 1 ? exact[0]! : null;
  const query = suggestFor === 'symbol' ? newSymbol : suggestFor === 'name' ? newName : '';
  const suggestions = query.trim().length >= (suggestFor === 'name' ? 2 : 1)
    ? directory.search(query, 6, suggestFor === 'name' ? 'name' : 'symbol').filter((e) => !(listed && e === listed && newName === e.name)) : [];

  const onSymbol = (v: string) => {
    const sym = v.toUpperCase();
    setNewSymbol(sym);
    setSuggestFor('symbol');
    const hit = directory.bySymbol(sym);
    if (hit.length === 1 && (!newName || nameAuto)) { setNewName(hit[0]!.name); setNameAuto(true); }
    else if (hit.length !== 1 && nameAuto) { setNewName(''); setNameAuto(false); }
  };
  const onName = (v: string) => { setNewName(v); setNameAuto(false); setSuggestFor('name'); };
  const pick = (e: DirectoryEntry) => {
    const x = entryInstrument(e);
    setNewSymbol(x.symbol); setNewName(x.name); setNameAuto(true);
    setNewClass(x.assetClass); setNewCcy(x.currency); setClassTouched(false); setSuggestFor(null);
  };

  // Yeni varlıkta sınıf: dizinde varsa oradan, yoksa koddan tahmin (kullanıcı seçmediyse)
  useEffect(() => {
    if (!newMode || classTouched || !newSymbol) return;
    const hit = directory.bySymbol(newSymbol);
    const g = hit.length === 1 ? entryInstrument(hit[0]!) : guessInstrument(newSymbol);
    setNewClass(g.assetClass);
    setNewCcy(g.currency);
  }, [newSymbol, newMode, classTouched]);

  const instrument: Instrument | undefined = newMode
    ? (newSymbol ? { id: instrumentId(newClass, newSymbol.trim()), symbol: newSymbol.trim().toUpperCase(), name: newName.trim() || newSymbol.trim().toUpperCase(), assetClass: newClass, currency: newCcy } : undefined)
    : base.instruments.find((i) => i.id === instId);
  const currency: Currency = instrument?.currency ?? 'TRY';
  const isoDate = parseInputDate(date);

  // İşlem günü kurlarını getir (düzenlemede mevcut kurlar korunur)
  useEffect(() => {
    if (!isoDate || (editing && isoDate === editing.date)) return;
    let alive = true;
    setFxLoading(true);
    (async () => {
      try {
        const usd = await providers.fx.getRateOn('USD', isoDate);
        if (!alive) return;
        setUsdTry(numToInput(usd, 4));
        if (currency === 'USD') setFxTry(numToInput(usd, 4));
        else if (currency === 'EUR') setFxTry(numToInput(await providers.fx.getRateOn('EUR', isoDate), 4));
      } catch (e) {
        log.warn('kur alınamadı', { message: String(e) });
      } finally { if (alive) setFxLoading(false); }
    })();
    return () => { alive = false; };
  }, [isoDate, currency]);

  const isTrade = TRADE_TYPES.includes(type);
  const draft: TransactionDraft | null = useMemo(() => {
    const n = (s: string) => parseInputNumber(s) ?? undefined;
    if (!instrument) return null;
    return {
      type, instrumentId: instrument.id, date: isoDate ?? '', currency,
      quantity: isTrade ? n(qty) : undefined, price: isTrade ? n(price) : undefined,
      commission: isTrade ? n(commission) : undefined, amount: isTrade ? undefined : n(amount),
      usdTRY: n(usdTry), fxToTRY: currency === 'TRY' ? 1 : n(fxTry), note: note.trim() || undefined,
    };
  }, [type, instrument?.id, isoDate, currency, qty, price, commission, amount, usdTry, fxTry, note, isTrade]);

  const total = draft && isTrade && draft.quantity && draft.price
    ? draft.quantity * draft.price + (type === 'buy' ? 1 : -1) * (draft.commission ?? 0) : null;

  const err = (f: FieldError['field']) => errors.find((e) => e.field === f)?.message;
  const unparsable = (label: string, s: string) => (s.trim() && parseInputNumber(s) === null ? `${label} sayı olmalı (örn. 1.234,56)` : undefined);

  const save = async () => {
    setSaveError(null);
    if (!draft || !instrument) { setErrors([{ field: 'instrument', message: newMode ? 'Sembol girin.' : 'Varlık seçin.' }]); return; }
    const fe = validateDraft(draft, { today: todayISO(), instrument, requireFx: true });
    if (!isoDate) fe.push({ field: 'date', message: 'Tarihi GG.AA.YYYY biçiminde girin.' });
    setErrors(fe);
    if (fe.length) return;
    const tx = draftToTransaction(draft, editing?.id);
    setSaving(true);
    try {
      await onSave((p) => {
        const withInst = ensureInstrument(p, instrument).portfolio;
        return editing ? updateTransaction(withInst, tx) : addTransaction(withInst, tx);
      });
    } catch (e) {
      setSaveError(e instanceof LedgerError ? e.message : 'Kaydedilemedi.');
      if (!(e instanceof LedgerError)) log.error('işlem kaydedilemedi', { message: String(e) });
    } finally { setSaving(false); }
  };

  return (
    <ScrollView contentContainerStyle={st.wrap} keyboardShouldPersistTaps="handled">
      <Text style={st.h1}>{editing ? 'İşlemi düzenle' : 'İşlem ekle'}</Text>

      <Card>
        <SectionTitle>İşlem türü</SectionTitle>
        <View style={st.chips}>
          {FORM_TYPES.map((t) => <Chip key={t} label={TYPE_LABEL[t]} active={type === t} onPress={() => setType(t)} />)}
        </View>
      </Card>

      <Card>
        <SectionTitle right={!editing && base.instruments.length ? <Chip label={newMode ? 'Listeden seç' : '+ Yeni varlık'} onPress={() => setNewMode(!newMode)} /> : undefined}>
          Varlık
        </SectionTitle>
        {newMode ? (
          <>
            <Field label="Sembol / kod" value={newSymbol} onChangeText={onSymbol} placeholder="THYAO, UPRO, QQQ, GRAM"
              autoCapitalize="characters" error={err('instrument')} />
            {suggestFor === 'symbol' ? <Suggestions items={suggestions} onPick={pick} /> : null}
            <Field label="Ad" value={newName} onChangeText={onName} autoCapitalize="words" placeholder="Şirket veya fon adıyla arayın"
              hint={listed && newName === listed.name ? `Listeden: ${entryLabel(listed)}` : undefined} />
            {suggestFor === 'name' ? <Suggestions items={suggestions} onPick={pick} /> : null}
            <Text style={st.label}>Varlık sınıfı{!classTouched && newSymbol ? (listed ? ' (listeden)' : ' (tahmin; kontrol edin)') : ''}</Text>
            <View style={st.chips}>
              {CLASSES.map((c) => (
                <Chip key={c} label={ASSET_CLASS_LABEL[c]} active={newClass === c}
                  onPress={() => { setNewClass(c); setNewCcy(defaultCurrency(c)); setClassTouched(true); }} />
              ))}
            </View>
            <Text style={st.label}>Para birimi</Text>
            <View style={st.chips}>
              {(['TRY', 'USD', 'EUR'] as Currency[]).map((c) => <Chip key={c} label={c} active={newCcy === c} onPress={() => setNewCcy(c)} />)}
            </View>
          </>
        ) : (
          <>
            <View style={st.chips}>
              {base.instruments.map((i) => (
                <Chip key={i.id} label={`${i.symbol} · ${ASSET_CLASS_LABEL[i.assetClass]}`} active={instId === i.id}
                  onPress={() => !editing && setInstId(i.id)} />
              ))}
            </View>
            {editing && editInst ? <Text style={st.hint}>Düzenlemede varlık değiştirilemez; silip yeniden ekleyin.</Text> : null}
            {err('instrument') ? <Text style={st.error}>{err('instrument')}</Text> : null}
          </>
        )}
      </Card>

      <Card>
        <SectionTitle>Ayrıntılar</SectionTitle>
        <DateField label="Tarih" value={date} onChangeText={setDate} error={err('date')} max={todayISO()} />
        {isTrade ? (
          <>
            <Field label={instrument?.unit === 'gram' || instrument?.assetClass === 'gold' ? 'Miktar (gram)' : 'Adet'} value={qty} onChangeText={setQty}
              keyboardType="decimal-pad" error={err('quantity') ?? unparsable('Adet', qty)} />
            <Field label={`Birim fiyat (${currency})`} value={price} onChangeText={setPrice} keyboardType="decimal-pad"
              error={err('price') ?? err('currency') ?? unparsable('Fiyat', price)} />
            <Field label={`Komisyon (${currency})`} value={commission} onChangeText={setCommission} keyboardType="decimal-pad"
              error={err('commission') ?? unparsable('Komisyon', commission)} hint="Aracı kurumun aldığı komisyon ve BSMV dahil." />
            {total !== null ? <Text style={st.total}>{type === 'buy' ? 'Ödenen' : 'Alınan'}: {formatMoney(total, currency)} (komisyon dahil)</Text> : null}
          </>
        ) : (
          <Field label={`Tutar (${currency})`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad"
            error={err('amount') ?? unparsable('Tutar', amount)}
            hint={type === 'dividend' || type === 'coupon' || type === 'interest' ? 'Brüt tutar. Kesilen stopajı ayrı "Stopaj" işlemi olarak girin.' : undefined} />
        )}
        <Field label={`USD/TRY (işlem günü)${fxLoading ? ' · alınıyor…' : ''}`} value={usdTry} onChangeText={setUsdTry} keyboardType="decimal-pad"
          error={err('usdTRY') ?? unparsable('Kur', usdTry)} hint="Otomatik doldurulur; aracı kurum dökümündeki kurla düzeltebilirsiniz." />
        {currency === 'EUR' ? (
          <Field label="EUR/TRY (işlem günü)" value={fxTry} onChangeText={setFxTry} keyboardType="decimal-pad" error={err('fxToTRY')} />
        ) : null}
        <Field label="Not (isteğe bağlı)" value={note} onChangeText={setNote} autoCapitalize="sentences" />
      </Card>

      {saveError ? <Notice text={saveError} /> : null}
      <View style={st.actions}>
        <Button label={saving ? 'Kaydediliyor…' : 'Kaydet'} onPress={save} disabled={saving} />
        <Button label="Vazgeç" kind="secondary" onPress={onCancel} />
      </View>
    </ScrollView>
  );
}

function Suggestions({ items, onPick }: { items: DirectoryEntry[]; onPick: (e: DirectoryEntry) => void }) {
  if (!items.length) return null;
  return (
    <View style={st.sugg} accessibilityRole="list">
      {items.map((e) => (
        <Pressable key={`${e.market}:${e.symbol}`} onPress={() => onPick(e)} accessibilityRole="button"
          accessibilityLabel={`${e.symbol}, ${e.name}, ${entryLabel(e)}`} style={({ pressed }) => [st.suggRow, pressed && { backgroundColor: colors.chip }]}>
          <Text style={st.suggSym}>{e.symbol}</Text>
          <Text style={st.suggName} numberOfLines={1}>{e.name}</Text>
          <Text style={st.suggTag}>{entryLabel(e)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const st = StyleSheet.create({
  sugg: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: 8, marginTop: -6, marginBottom: space.m, overflow: 'hidden' },
  suggRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.s, minHeight: 44, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  suggSym: { width: 64, fontWeight: '800', color: colors.ink, fontSize: font.s },
  suggName: { flex: 1, color: colors.ink, fontSize: font.s },
  suggTag: { color: colors.muted, fontSize: 11, marginLeft: space.s },
  wrap: { padding: space.l, paddingBottom: 120 },
  h1: { fontSize: font.xl, fontWeight: '800', color: colors.ink, marginBottom: space.m },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
  label: { fontSize: font.s, color: colors.muted, marginBottom: 6, fontWeight: '600' },
  hint: { fontSize: 11, color: colors.muted },
  error: { fontSize: font.s, color: colors.down },
  total: { fontSize: font.m, fontWeight: '700', color: colors.ink, marginBottom: space.m },
  actions: { flexDirection: 'row' },
});
