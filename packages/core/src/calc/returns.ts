/**
 * Getiri hesapları: reel getiri (TÜFE), kur etkisi ayrıştırma, maksimum düşüş (drawdown).
 */
import type { CpiSeries, ISODate, Lot, PricePoint } from '../types';

/** Ay anahtarı ("2024-03") için TÜFE; o ay yoksa bir önceki mevcut ay. */
export function cpiAt(series: CpiSeries, date: ISODate): number | null {
  const key = date.slice(0, 7);
  if (series[key] !== undefined) return series[key]!;
  const keys = Object.keys(series).filter((k) => k <= key).sort();
  const last = keys[keys.length - 1];
  return last ? series[last]! : null;
}

/** (1 + nominal) / (1 + enflasyon) - 1 */
export function realReturn(nominal: number, cpiStart: number, cpiEnd: number): number {
  return (1 + nominal) / (cpiEnd / cpiStart) - 1;
}

/**
 * Lot bazında reel getiri: her lotun TL maliyeti alış ayından bugüne TÜFE ile
 * şişirilir; değer bu "bugünün parasıyla maliyet" ile karşılaştırılır.
 */
export function realReturnFromLots(lots: Lot[], currentValueTRY: number, cpi: CpiSeries, today: ISODate): number | null {
  const cpiNow = cpiAt(cpi, today);
  if (!cpiNow || lots.length === 0) return null;
  let inflatedCost = 0;
  for (const l of lots) {
    const c = cpiAt(cpi, l.date);
    if (!c) return null;
    inflatedCost += l.quantity * l.unitCostTRY * (cpiNow / c);
  }
  return inflatedCost > 0 ? currentValueTRY / inflatedCost - 1 : null;
}

/**
 * Yabancı para varlıkta TL getirisini ikiye ayırır:
 *   (1 + TL getiri) = (1 + yerel getiri) × (1 + kur getirisi)
 */
export function fxBreakdown(costNative: number, valueNative: number, costTRY: number, valueTRY: number) {
  const localReturn = valueNative / costNative - 1;
  const totalTRY = valueTRY / costTRY - 1;
  const fxReturn = (1 + totalTRY) / (1 + localReturn) - 1;
  return { localReturn, fxReturn, totalTRY };
}

export interface DrawdownResult {
  maxDrawdown: number;         // 0 veya negatif: -0,35 = %35 düşüş
  peakDate: ISODate | null;
  troughDate: ISODate | null;
  recoveredDate: ISODate | null; // zirve seviyesine dönüş; dönmediyse null
  currentDrawdown: number;
}

export function maxDrawdown(series: PricePoint[]): DrawdownResult {
  const pts = [...series].filter((p) => Number.isFinite(p.value) && p.value > 0).sort((a, b) => a.date.localeCompare(b.date));
  const res: DrawdownResult = { maxDrawdown: 0, peakDate: null, troughDate: null, recoveredDate: null, currentDrawdown: 0 };
  if (pts.length === 0) return res;
  let peak = pts[0]!;
  let mddPeak: PricePoint | null = null;
  for (const p of pts) {
    if (p.value > peak.value) peak = p;
    const dd = p.value / peak.value - 1;
    if (dd < res.maxDrawdown) {
      res.maxDrawdown = dd;
      res.peakDate = peak.date;
      res.troughDate = p.date;
      mddPeak = peak;
    }
  }
  if (mddPeak && res.troughDate) {
    const after = pts.find((p) => p.date > res.troughDate! && p.value >= mddPeak!.value);
    res.recoveredDate = after?.date ?? null;
  }
  const last = pts[pts.length - 1]!;
  const runningPeak = Math.max(...pts.map((p) => p.value));
  res.currentDrawdown = last.value / runningPeak - 1;
  return res;
}

/** Yıllıklandırılmış getiri (CAGR). Gün sayısı < 365 ise null (yanıltıcı olmasın). */
export function annualized(totalReturn: number, startDate: ISODate, endDate: ISODate): number | null {
  const days = (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000;
  if (days < 365) return null;
  return Math.pow(1 + totalReturn, 365 / days) - 1;
}
