/** Uygulamaya gömülü sembol dizini (ABD hisse/ETF + BIST); ağ gerektirmez. */
import { createDirectory, entryInstrument, type DirectoryData } from '@hayvar/core';
import instrumentsJson from '@hayvar/core/fixtures/instruments.json';

export const directory = createDirectory(instrumentsJson as unknown as DirectoryData);

/** Kod dizinde tek bir kayda karşılık geliyorsa ad, sınıf ve para birimi (CSV içe aktarma). */
export function lookupSymbol(symbol: string) {
  const hit = directory.bySymbol(symbol);
  return hit.length === 1 ? entryInstrument(hit[0]!) : null;
}
