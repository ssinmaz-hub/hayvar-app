/**
 * Yedekle ve geri yükle.
 *  - Yedek: portföyün tamamı (varlıklar, işlemler) JSON olarak. Web'de kopyalanır veya dosyaya
 *    indirilir; telefonda dosya olarak paylaşılır. İndirme/kopyalama engelliyse metin kutusu gösterilir.
 *  - Geri yükleme: yapıştırılan metin veya seçilen dosya önce doğrulanır (yapı + defter kuralları),
 *    özeti gösterilir, onayla mevcut verinin yerine konur.
 * Yedek tutar içerir; bu yüzden ekranda uyarı vardır ve loglara içerik yazılmaz.
 */
import React, { useState } from 'react';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import {
  backupFileName, backupInfo, backupInfoText, BackupError, createBackup, formatTRDateTime, parseBackup, utf8Encode,
  type Portfolio,
} from '@hayvar/core';
import { Button, Card, Notice, SectionTitle } from '../components/ui';
import { colors, font, radius, space } from '../theme';
import { confirmCritical } from '../services/auth';
import { log } from '../services/logger';
import type { StorageMode } from '../services/data';

const STORAGE_TEXT: Record<StorageMode, { text: string; tone: 'info' | 'warn' }> = {
  device: { text: 'Verileriniz bu cihazda şifreli saklanıyor. Telefon değiştirirken veya sıfırlarken yedek alın.', tone: 'info' },
  browser: { text: 'Verileriniz bu tarayıcıda şifreli saklanıyor. Tarayıcı verilerini temizlerseniz veya başka cihazdan açarsanız görünmez; yedek alın.', tone: 'info' },
  memory: { text: 'Bu tarayıcı kalıcı kayda izin vermiyor: sayfa yenilenince veya kapanınca girdiğiniz veriler kaybolur. Şimdi yedek alın.', tone: 'warn' },
};

export function BackupPanel({ portfolio, hasOwnData, storage, onRestore }: {
  portfolio: Portfolio; hasOwnData: boolean; storage: StorageMode | null; onRestore: (p: Portfolio) => Promise<void>;
}) {
  const [shown, setShown] = useState<string | null>(null);     // kopyalanamadıysa gösterilen yedek metni
  const [msg, setMsg] = useState<{ text: string; tone: 'info' | 'warn' } | null>(null);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState<{ portfolio: Portfolio; summary: string; exportedAt: string | null } | null>(null);

  const text = () => createBackup(portfolio);

  const copy = async () => {
    const t = text();
    setMsg(null);
    try {
      await navigator.clipboard.writeText(t);
      setShown(null);
      setMsg({ text: 'Yedek panoya kopyalandı. Not uygulamasına, e-postanıza veya güvenli bir dosyaya yapıştırın.', tone: 'info' });
    } catch {
      setShown(t);
      setMsg({ text: 'Tarayıcı panoya kopyalamaya izin vermedi. Aşağıdaki metnin tamamını seçip kopyalayın.', tone: 'warn' });
    }
  };

  const saveFile = async () => {
    const t = text();
    setMsg(null);
    try {
      if (Platform.OS === 'web') {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([t], { type: 'application/json' }));
        a.download = backupFileName();
        a.click();
        setShown(t);   // indirme engelli çerçevelerde de yedek kaybolmasın
        setMsg({ text: 'İndirme başlamadıysa aşağıdaki metni kopyalayıp saklayın.', tone: 'info' });
        return;
      }
      const f = new File(Paths.cache, backupFileName());
      if (f.exists) f.delete();
      f.write(utf8Encode(t));
      await Sharing.shareAsync(f.uri, { mimeType: 'application/json', dialogTitle: 'Yedeği kaydet' });
    } catch (e) {
      log.warn('yedek kaydedilemedi', { message: String(e) });
      setShown(t);
      setMsg({ text: 'Dosya kaydedilemedi. Aşağıdaki metni kopyalayıp saklayın.', tone: 'warn' });
    }
  };

  const check = (t: string) => {
    setMsg(null);
    setPending(null);
    try {
      const r = parseBackup(t);
      setPending({ portfolio: r.portfolio, summary: backupInfoText(r.info), exportedAt: r.info.exportedAt });
    } catch (e) {
      setMsg({ text: e instanceof BackupError ? e.message : 'Yedek okunamadı.', tone: 'warn' });
    }
  };

  const pickFile = () => {
    if (Platform.OS !== 'web') return;
    const el = document.createElement('input');
    el.type = 'file';
    el.accept = '.json,application/json,text/plain';
    el.onchange = async () => {
      const f = el.files?.[0];
      if (!f) return;
      if (f.size > 20 * 1024 * 1024) { setMsg({ text: 'Dosya çok büyük.', tone: 'warn' }); return; }
      const t = await f.text();
      setInput(t);
      check(t);
    };
    el.click();
  };

  const restore = async () => {
    if (!pending) return;
    if (!(await confirmCritical(hasOwnData ? 'Mevcut portföyünüzün yerine yedeği yüklemek' : 'Yedeği yüklemek'))) return;
    try {
      await onRestore(pending.portfolio);
      setMsg({ text: `Yedek yüklendi: ${pending.summary}.`, tone: 'info' });
      setPending(null);
      setInput('');
    } catch (e) {
      log.error('yedek yüklenemedi', { message: String(e) });
      setMsg({ text: 'Yedek yüklenemedi; mevcut veriniz değişmedi.', tone: 'warn' });
    }
  };

  const cur = backupInfo(portfolio);
  return (
    <Card>
      <SectionTitle>Yedekle ve geri yükle</SectionTitle>
      {storage ? <Notice tone={STORAGE_TEXT[storage].tone} text={STORAGE_TEXT[storage].text} /> : null}

      <Text style={st.h}>Yedek al</Text>
      {hasOwnData ? (
        <>
          <Text style={st.sub}>Kendi portföyünüz: {backupInfoText(cur)}</Text>
          <View style={st.row}>
            {Platform.OS === 'web' ? <Button label="Yedeği kopyala" onPress={copy} /> : null}
            <Button label={Platform.OS === 'web' ? 'Dosyaya indir' : 'Yedeği kaydet / paylaş'} kind={Platform.OS === 'web' ? 'secondary' : 'primary'} onPress={saveFile} />
          </View>
          <Text style={st.sub}>Yedek alış/satış tutarlarınızı içerir; yalnızca güvendiğiniz bir yerde saklayın.</Text>
        </>
      ) : <Text style={st.sub}>Henüz kendi işleminiz yok (örnek portföy gösteriliyor).</Text>}
      {shown ? (
        <TextInput value={shown} editable={false} multiline selectTextOnFocus style={st.box} accessibilityLabel="Yedek metni" />
      ) : null}

      <Text style={[st.h, { marginTop: space.m }]}>Geri yükle</Text>
      <TextInput value={input} onChangeText={(v) => { setInput(v); setPending(null); }} multiline placeholder="Yedek metnini buraya yapıştırın"
        placeholderTextColor={colors.muted} style={st.box} autoCorrect={false} autoCapitalize="none" accessibilityLabel="Yedek metni yapıştır" />
      <View style={st.row}>
        <Button label="Kontrol et" kind="secondary" onPress={() => check(input)} disabled={!input.trim()} />
        {Platform.OS === 'web' ? <Button label="Dosyadan seç" kind="secondary" onPress={pickFile} /> : null}
      </View>
      {pending ? (
        <View style={st.preview}>
          <Text style={st.title}>Yedek geçerli: {pending.summary}</Text>
          {pending.exportedAt ? <Text style={st.sub}>Alınma zamanı {formatTRDateTime(pending.exportedAt)}</Text> : null}
          {hasOwnData ? <Text style={st.sub}>Yüklenirse bu cihazdaki mevcut portföyün ({backupInfoText(cur)}) yerine geçer.</Text> : null}
          <View style={st.row}><Button label="Yedeği yükle" onPress={restore} /></View>
        </View>
      ) : null}
      {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
    </Card>
  );
}

const st = StyleSheet.create({
  h: { fontSize: font.m, fontWeight: '700', color: colors.ink, marginTop: space.s, marginBottom: 4 },
  title: { fontSize: font.m, fontWeight: '700', color: colors.ink },
  sub: { fontSize: 12, color: colors.muted, marginTop: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.s },
  box: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.s, padding: space.s, minHeight: 96, maxHeight: 200,
    fontSize: 12, color: colors.ink, backgroundColor: colors.bg, marginTop: space.s, textAlignVertical: 'top' },
  preview: { marginTop: space.m, padding: space.m, borderRadius: radius.s, backgroundColor: colors.bg },
});
