/**
 * Takvim yardımcıları (tarih seçici): Pazartesi ile başlayan ay ızgarası, Türkçe ay ve gün adları.
 * Tüm tarihler ISO "YYYY-AA-GG" metnidir; saat dilimi kaymasını önlemek için UTC ile hesaplanır.
 */
import type { ISODate } from '../types';

export const TR_MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
export const TR_WEEKDAYS_SHORT = ['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pz'];

export function isoOf(y: number, m: number, d: number): ISODate {
  return `${String(y).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

export interface CalendarCell { iso: ISODate; day: number; inMonth: boolean; disabled: boolean }

/** 6 haftalık (42 hücre) ızgara; ay dışı günler de doldurulur. m: 0-11. */
export function monthGrid(y: number, m: number, opts: { min?: ISODate; max?: ISODate } = {}): CalendarCell[] {
  const first = new Date(Date.UTC(y, m, 1));
  const lead = (first.getUTCDay() + 6) % 7;            // Pazartesi = 0
  const cells: CalendarCell[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(Date.UTC(y, m, 1 - lead + i));
    const iso = isoOf(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    cells.push({ iso, day: d.getUTCDate(), inMonth: d.getUTCMonth() === m,
      disabled: (!!opts.min && iso < opts.min) || (!!opts.max && iso > opts.max) });
  }
  return cells;
}

export function addMonths(y: number, m: number, delta: number): { y: number; m: number } {
  const t = y * 12 + m + delta;
  return { y: Math.floor(t / 12), m: ((t % 12) + 12) % 12 };
}
