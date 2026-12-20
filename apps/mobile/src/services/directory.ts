/** Uygulamaya gömülü sembol dizini (ABD hisse/ETF + BIST); ağ gerektirmez. */
import { createDirectory, type DirectoryData } from '@hayvar/core';
import instrumentsJson from '@hayvar/core/fixtures/instruments.json';

export const directory = createDirectory(instrumentsJson as unknown as DirectoryData);
