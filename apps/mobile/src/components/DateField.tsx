/**
 * Tarih alanı: elle yazılabilir (GG.AA.YYYY) ve "Takvim" ile aydan seçilebilir.
 * Takvim Pazartesi ile başlar; ileri tarih kapalıdır (max). Web ve mobilde aynı bileşen.
 */
import React, { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { addMonths, formatTRDate, monthGrid, TR_MONTHS, TR_WEEKDAYS_SHORT, type ISODate } from '@hayvar/core';
import { colors, font, radius, space } from '../theme';
import { isoToInput, parseInputDate, todayISO } from '../services/input';

export function DateField({ label, value, onChangeText, error, hint, max, min }: {
  label: string; value: string; onChangeText: (v: string) => void; error?: string; hint?: string;
  max?: ISODate; min?: ISODate;
}) {
  const [open, setOpen] = useState(false);
  const iso = parseInputDate(value);
  return (
    <View style={st.field}>
      <Text style={st.label}>{label}</Text>
      <View style={st.row}>
        <TextInput value={value} onChangeText={onChangeText} placeholder="GG.AA.YYYY" keyboardType="numbers-and-punctuation"
          autoCorrect={false} accessibilityLabel={label} placeholderTextColor={colors.muted}
          style={[st.input, error ? { borderColor: colors.down } : null]} />
        <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${label}: takvimden seç`} style={st.btn}>
          <Text style={st.btnText}>Takvim</Text>
        </Pressable>
      </View>
      {error ? <Text style={st.error}>{error}</Text> : iso ? <Text style={st.hint}>{formatTRDate(iso)}{hint ? ` · ${hint}` : ''}</Text>
        : hint ? <Text style={st.hint}>{hint}</Text> : null}
      {open ? (
        <CalendarModal value={iso} max={max} min={min} onClose={() => setOpen(false)}
          onPick={(d) => { onChangeText(isoToInput(d)); setOpen(false); }} />
      ) : null}
    </View>
  );
}

function CalendarModal({ value, max, min, onPick, onClose }: {
  value: ISODate | null; max?: ISODate; min?: ISODate; onPick: (iso: ISODate) => void; onClose: () => void;
}) {
  const today = todayISO();
  const start = value ?? (max && max < today ? max : today);
  const [ym, setYm] = useState({ y: Number(start.slice(0, 4)), m: Number(start.slice(5, 7)) - 1 });
  const cells = useMemo(() => monthGrid(ym.y, ym.m, { max, min }), [ym, max, min]);
  const move = (d: number) => setYm(addMonths(ym.y, ym.m, d));
  const todayOk = (!max || today <= max) && (!min || today >= min);
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={st.backdrop} onPress={onClose} accessibilityLabel="Kapat">
        <Pressable style={st.sheet} onPress={() => {}} accessibilityViewIsModal>
          <View style={st.head}>
            <Nav label="«" a11y="Önceki yıl" onPress={() => move(-12)} />
            <Nav label="‹" a11y="Önceki ay" onPress={() => move(-1)} />
            <Text style={st.title} accessibilityRole="header">{TR_MONTHS[ym.m]} {ym.y}</Text>
            <Nav label="›" a11y="Sonraki ay" onPress={() => move(1)} />
            <Nav label="»" a11y="Sonraki yıl" onPress={() => move(12)} />
          </View>
          <View style={st.grid}>
            {TR_WEEKDAYS_SHORT.map((w) => <Text key={w} style={[st.cell, st.wd]}>{w}</Text>)}
            {cells.map((c) => {
              const sel = c.iso === value;
              return (
                <Pressable key={c.iso} disabled={c.disabled} onPress={() => onPick(c.iso)} accessibilityRole="button"
                  accessibilityLabel={formatTRDate(c.iso)} accessibilityState={{ selected: sel, disabled: c.disabled }}
                  style={[st.cell, st.day, sel && st.sel, c.iso === today && !sel && st.today]}>
                  <Text style={[st.dayText, !c.inMonth && st.out, c.disabled && st.dis, sel && { color: '#fff', fontWeight: '800' }]}>{c.day}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={st.foot}>
            {todayOk ? <Pressable onPress={() => onPick(today)} style={st.footBtn} accessibilityRole="button"><Text style={st.link}>Bugün</Text></Pressable> : <View />}
            <Pressable onPress={onClose} style={st.footBtn} accessibilityRole="button"><Text style={st.link}>Vazgeç</Text></Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Nav({ label, a11y, onPress }: { label: string; a11y: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={a11y} style={st.nav}>
      <Text style={st.navText}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  field: { marginBottom: space.m },
  label: { fontSize: font.s, color: colors.muted, marginBottom: 4, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'stretch' },
  input: { flex: 1, borderWidth: 1, borderColor: colors.line, borderRadius: radius.s, paddingHorizontal: space.m, paddingVertical: 10,
    fontSize: font.m, color: colors.ink, backgroundColor: colors.card },
  btn: { marginLeft: space.s, paddingHorizontal: space.m, justifyContent: 'center', borderRadius: radius.s, backgroundColor: colors.chip, minHeight: 44 },
  btnText: { color: colors.ink, fontWeight: '700', fontSize: font.s },
  hint: { fontSize: 11, color: colors.muted, marginTop: 4 },
  error: { fontSize: 11, color: colors.down, marginTop: 4 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', alignItems: 'center', padding: space.l },
  sheet: { width: '100%', maxWidth: 360, backgroundColor: colors.card, borderRadius: radius.l, padding: space.m },
  head: { flexDirection: 'row', alignItems: 'center', marginBottom: space.s },
  title: { flex: 1, textAlign: 'center', fontSize: font.m, fontWeight: '800', color: colors.ink },
  nav: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  navText: { fontSize: 22, color: colors.ink, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, alignItems: 'center', justifyContent: 'center' },
  wd: { fontSize: 11, color: colors.muted, fontWeight: '700', paddingVertical: 6, textAlign: 'center' },
  day: { height: 44, borderRadius: 22 },
  dayText: { fontSize: font.m, color: colors.ink, fontVariant: ['tabular-nums'] },
  out: { color: colors.muted, opacity: 0.6 },
  dis: { opacity: 0.3 },
  sel: { backgroundColor: colors.accent },
  today: { borderWidth: 1, borderColor: colors.accent },
  foot: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.s },
  footBtn: { paddingHorizontal: space.m, minHeight: 44, justifyContent: 'center' },
  link: { color: colors.accent, fontWeight: '700', fontSize: font.m },
});
