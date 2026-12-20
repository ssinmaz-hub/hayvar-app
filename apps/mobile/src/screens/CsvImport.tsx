/**
 * CSV içe aktarma sihirbazı: dosya seç (veya metni yapıştır) → sütun eşleştir → önizle → içe aktar.
 *  - Kodlama (UTF-8 / Windows-1254), ayraç, sayı biçimi ve tarih sırası otomatik bulunur; değiştirilebilir.
 *  - Tahmini varlık sınıfları kullanıcıya gösterilir ve tek dokunuşla düzeltilir.
 *  - İçe aktarma atomiktir: bir satır bile uygulanamazsa hiçbir şey kaydedilmez.
 */
import React, { useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { File } from 'expo-file-system';
import {
  ASSET_CLASS_LABEL, autoMap, commitImport, decodeText, FIELD_LABEL, ImportError, LedgerError, missingRequired, parseCsv, previewImport,
  type AssetClass, type ColumnMapping, type DateOrder, type ImportField, type NumberLocale, type ParsedCsv, type Portfolio,
} from '@hayvar/core';
import { Button, Card, Chip, Field, Notice, SectionTitle } from '../components/ui';
import { colors, font, space } from '../theme';
import { providers } from '../services/data';
import { todayISO } from '../services/input';
import { log } from '../services/logger';
import { lookupSymbol } from '../services/directory';

const FIELDS: ImportField[] = ['date', 'type', 'symbol', 'quantity', 'price', 'amount', 'commission', 'currency', 'name', 'assetClass'];
const CLASSES: AssetClass[] = ['bist_equity', 'tefas_fund', 'us_etf', 'us_equity', 'gold', 'sukuk', 'bond', 'commodity'];
const CSV_TYPES = ['text/csv', 'text/comma-separated-values', 'text/plain', 'application/vnd.ms-excel', 'text/tab-separated-values'];
const DELIM_LABEL: Record<string, string> = { ';': 'noktalı virgül', ',': 'virgül', '\t': 'sekme', '|': 'dikey çizgi' };

type Step = 'source' | 'map' | 'preview';

export function CsvImport({ base, onImported, onCancel }: {
  base: Portfolio;
  onImported: (next: Portfolio, summary: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<Step>('source');
  const [csv, setCsv] = useState<ParsedCsv | null>(null);
  const [encoding, setEncoding] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [pasted, setPasted] = useState('');
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [numberLocale, setNumberLocale] = useState<NumberLocale | undefined>();
  const [dateOrder, setDateOrder] = useState<DateOrder | undefined>();
  const [overrides, setOverrides] = useState<Record<string, AssetClass>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = (text: string, enc: string | null, name: string | null) => {
    const parsed = parseCsv(text);
    if (!parsed.headers.length || !parsed.rows.length) { setError('Dosyada başlık ve en az bir veri satırı bulunamadı.'); return; }
    setCsv(parsed); setEncoding(enc); setFileName(name);
    setMapping(autoMap(parsed.headers));
    setNumberLocale(undefined); setDateOrder(undefined); setOverrides({});
    setError(null); setStep('map');
  };

  const pick = async () => {
    setError(null);
    try {
      const res = await File.pickFileAsync({ mimeTypes: CSV_TYPES });
      if (res.canceled) return;
      const file = res.result;
      const bytes = await file.bytes();
      if (bytes.length > 5_000_000) { setError('Dosya çok büyük (en fazla 5 MB).'); return; }
      const { text, encoding: enc } = decodeText(bytes);
      load(text, enc, file.name);
    } catch (e) {
      log.warn('csv seçilemedi', { message: String(e) });
      setError('Dosya açılamadı. Metni kopyalayıp aşağıya yapıştırmayı deneyin.');
    }
  };

  const preview = useMemo(() => (csv && step === 'preview'
    ? previewImport(csv, mapping, base, { today: todayISO(), numberLocale, dateOrder, assetClassOverrides: overrides, lookup: lookupSymbol })
    : null), [csv, step, mapping, base, numberLocale, dateOrder, overrides]);

  const missing = missingRequired(mapping);

  const commit = async () => {
    if (!preview) return;
    setBusy(true); setError(null);
    try {
      const res = await commitImport(base, preview, providers.fx);
      const parts = [`${res.added} işlem eklendi`];
      if (res.skippedDuplicates) parts.push(`${res.skippedDuplicates} mükerrer atlandı`);
      if (res.skippedInvalid) parts.push(`${res.skippedInvalid} hatalı satır atlandı`);
      await onImported(res.portfolio, parts.join(', ') + '.');
    } catch (e) {
      if (e instanceof ImportError || e instanceof LedgerError) setError(e.message);
      else { log.error('içe aktarma başarısız', { message: String(e) }); setError('İçe aktarılamadı. Kur verisine ulaşılamamış olabilir; tekrar deneyin.'); }
    } finally { setBusy(false); }
  };

  // ------------------------------------------------------------ 1. kaynak
  if (step === 'source' || !csv) {
    return (
      <ScrollView contentContainerStyle={st.wrap} keyboardShouldPersistTaps="handled">
        <Text style={st.h1}>CSV içe aktar</Text>
        <Card>
          <SectionTitle>Dosyadan</SectionTitle>
          <Text style={st.p}>Aracı kurumunuzun işlem dökümünü (CSV / TXT) seçin. Türkçe karakterli (Windows-1254) dosyalar da okunur.</Text>
          <View style={st.row}><Button label="Dosya seç" onPress={pick} /></View>
        </Card>
        <Card>
          <SectionTitle>Ya da metni yapıştırın</SectionTitle>
          <Field label="CSV içeriği (başlık satırı dahil)" value={pasted} onChangeText={setPasted} multiline
            placeholder={'Tarih;İşlem;Sembol;Adet;Fiyat;Komisyon\n15.03.2025;Alış;THYAO;100;285,50;14,28'} autoCapitalize="none" />
          <View style={st.row}><Button label="Devam" kind="secondary" disabled={!pasted.trim()} onPress={() => load(pasted, null, null)} /></View>
        </Card>
        {error ? <Notice text={error} /> : null}
        <Notice tone="info" text="Dosya cihazınızda işlenir, sunucuya gönderilmez. Sadece kur bilgisi için işlem tarihleri sorgulanır." />
        <View style={st.row}><Button label="Vazgeç" kind="secondary" onPress={onCancel} /></View>
      </ScrollView>
    );
  }

  const sample = csv.rows[0] ?? [];

  // ------------------------------------------------------------ 2. eşleştirme
  if (step === 'map') {
    return (
      <ScrollView contentContainerStyle={st.wrap}>
        <Text style={st.h1}>Sütunları eşleştir</Text>
        <Text style={st.p}>
          {fileName ? `${fileName} · ` : ''}{csv.rows.length} satır · ayraç: {DELIM_LABEL[csv.delimiter] ?? csv.delimiter}
          {encoding ? ` · kodlama: ${encoding === 'utf-8' ? 'UTF-8' : 'Windows-1254 (Türkçe)'}` : ''}
        </Text>
        {FIELDS.map((f) => (
          <Card key={f}>
            <SectionTitle>{FIELD_LABEL[f]}{f === 'date' || f === 'symbol' ? ' *' : ''}</SectionTitle>
            <View style={st.chips}>
              <Chip label="Yok" active={mapping[f] === undefined} onPress={() => setMapping((m) => { const n = { ...m }; delete n[f]; return n; })} />
              {csv.headers.map((h, i) => (
                <Chip key={i} label={h || `Sütun ${i + 1}`} active={mapping[f] === i} onPress={() => setMapping((m) => ({ ...m, [f]: i }))} />
              ))}
            </View>
            {mapping[f] !== undefined ? <Text style={st.sample}>Örnek: {sample[mapping[f]!] || '(boş)'}</Text> : null}
          </Card>
        ))}
        {missing.length ? <Notice text={`Eksik: ${missing.map((f) => (f === 'quantity' ? 'Adet veya Tutar' : FIELD_LABEL[f])).join(', ')}`} /> : null}
        {!mapping.type && mapping.type !== 0 ? <Notice tone="info" text="İşlem türü sütunu yoksa tüm satırlar alış (adet varsa) sayılır." /> : null}
        <View style={st.row}>
          <Button label="Önizle" disabled={missing.length > 0} onPress={() => setStep('preview')} />
          <Button label="Geri" kind="secondary" onPress={() => setStep('source')} />
        </View>
      </ScrollView>
    );
  }

  // ------------------------------------------------------------ 3. önizleme
  const p = preview!;
  const bad = p.rows.filter((r) => r.errors.length);
  const warned = p.rows.filter((r) => !r.errors.length && r.warnings.length);
  const usable = p.stats.valid;   // valid: içe aktarılacak (hatasız ve mükerrer olmayan) satırlar
  const guessOf = (sym: string) => p.rows.find((r) => r.symbol === sym)?.guess;

  return (
    <ScrollView contentContainerStyle={st.wrap}>
      <Text style={st.h1}>Önizleme</Text>
      <Card>
        <SectionTitle>Özet</SectionTitle>
        <Text style={st.p}>{p.stats.total} satır · {usable} içe aktarılacak · {p.stats.duplicates} mükerrer · {p.stats.invalid} hatalı</Text>
        {p.stats.newInstruments.length ? <Text style={st.p}>Yeni varlıklar: {p.stats.newInstruments.join(', ')}</Text> : null}
        <Text style={st.label}>Sayı biçimi</Text>
        <View style={st.chips}>
          <Chip label="1.234,56 (TR)" active={p.numberLocale === 'tr'} onPress={() => setNumberLocale('tr')} />
          <Chip label="1,234.56 (EN)" active={p.numberLocale === 'en'} onPress={() => setNumberLocale('en')} />
        </View>
        <Text style={st.label}>Tarih sırası</Text>
        <View style={st.chips}>
          <Chip label="GG.AA.YYYY" active={p.dateOrder === 'dmy'} onPress={() => setDateOrder('dmy')} />
          <Chip label="AA/GG/YYYY" active={p.dateOrder === 'mdy'} onPress={() => setDateOrder('mdy')} />
        </View>
      </Card>

      {p.stats.uncertainInstruments.length ? (
        <Card>
          <SectionTitle>Varlık sınıfını kontrol edin</SectionTitle>
          <Text style={st.p}>Bu kodların türünü tahmin ettik. Yanlışsa düzeltin.</Text>
          {p.stats.uncertainInstruments.map((sym) => {
            const current = overrides[sym] ?? guessOf(sym)?.assetClass;
            return (
              <View key={sym} style={st.block}>
                <Text style={st.sym}>{sym}{!overrides[sym] && guessOf(sym) ? ` · ${guessOf(sym)!.reason}` : ''}</Text>
                <View style={st.chips}>
                  {CLASSES.map((c) => <Chip key={c} label={ASSET_CLASS_LABEL[c]} active={current === c} onPress={() => setOverrides((o) => ({ ...o, [sym]: c }))} />)}
                </View>
              </View>
            );
          })}
        </Card>
      ) : null}

      {bad.length ? (
        <Card>
          <SectionTitle>Hatalı satırlar ({bad.length})</SectionTitle>
          {bad.slice(0, 50).map((r) => <Text key={r.line} style={st.err}>Satır {r.line}: {r.errors.join(' ')}</Text>)}
          {bad.length > 50 ? <Text style={st.p}>… ve {bad.length - 50} satır daha</Text> : null}
          <Text style={st.p}>Hatalı satırlar atlanır; geri kalanlar içe aktarılır.</Text>
        </Card>
      ) : null}

      {warned.length ? (
        <Card>
          <SectionTitle>Uyarılar ({warned.length})</SectionTitle>
          {warned.slice(0, 20).map((r) => <Text key={r.line} style={st.warn}>Satır {r.line}: {r.warnings.join(' ')}</Text>)}
        </Card>
      ) : null}

      {error ? <Notice text={error} /> : null}
      <View style={st.row}>
        <Button label={busy ? 'İçe aktarılıyor…' : `${usable} işlemi içe aktar`} disabled={busy || usable === 0} onPress={commit} />
        <Button label="Geri" kind="secondary" onPress={() => setStep('map')} />
      </View>
      {Platform.OS === 'web' ? <Text style={st.p}>Web önizlemede kayıt yalnızca bu oturum için tutulur.</Text> : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  wrap: { padding: space.l, paddingBottom: 120 },
  h1: { fontSize: font.xl, fontWeight: '800', color: colors.ink, marginBottom: space.m },
  p: { fontSize: font.s, color: colors.muted, marginBottom: space.s },
  label: { fontSize: font.s, color: colors.muted, marginTop: space.s, marginBottom: 6, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', marginTop: space.s },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
  sample: { fontSize: 11, color: colors.muted },
  block: { marginTop: space.s },
  sym: { fontSize: font.m, fontWeight: '700', color: colors.ink, marginBottom: 4 },
  err: { fontSize: font.s, color: colors.down, marginBottom: 4 },
  warn: { fontSize: font.s, color: colors.ink, marginBottom: 4 },
});
