/**
 * İşlemlerden pozisyon üretimi (FIFO).
 * Komisyon alışta maliyete eklenir, satışta gelirden düşülür.
 */
import type { Lot, Position, Transaction } from '../types';

const EPS = 1e-9;

function emptyPosition(instrumentId: string): Position {
  return {
    instrumentId, quantity: 0, lots: [], costNative: 0, costTRY: 0, costUSD: 0,
    realized: { proceedsTRY: 0, costTRY: 0, pnlTRY: 0, proceedsUSD: 0, costUSD: 0, pnlUSD: 0 },
    income: { grossTRY: 0, grossUSD: 0, taxTRY: 0, taxUSD: 0 },
    fees: { commissionTRY: 0, custodyTRY: 0, commissionUSD: 0, custodyUSD: 0 },
  };
}

export class TransactionError extends Error {}

export function buildPositions(transactions: Transaction[]): Map<string, Position> {
  const sorted = [...transactions].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const positions = new Map<string, Position>();
  const get = (id: string) => {
    let p = positions.get(id);
    if (!p) positions.set(id, (p = emptyPosition(id)));
    return p;
  };

  for (const t of sorted) {
    const p = get(t.instrumentId);
    const toTRY = (x: number) => x * t.fxToTRY;
    const toUSD = (x: number) => (x * t.fxToTRY) / t.usdTRY;
    const commission = t.commission ?? 0;

    switch (t.type) {
      case 'buy': {
        if (!t.quantity || t.quantity <= 0 || t.price === undefined) throw new TransactionError(`${t.id}: alışta miktar/fiyat eksik`);
        const unitCost = (t.quantity * t.price + commission) / t.quantity;
        p.lots.push({ date: t.date, quantity: t.quantity, unitCost, unitCostTRY: toTRY(unitCost), unitCostUSD: toUSD(unitCost) });
        p.fees.commissionTRY += toTRY(commission);
        p.fees.commissionUSD += toUSD(commission);
        break;
      }
      case 'sell': {
        if (!t.quantity || t.quantity <= 0 || t.price === undefined) throw new TransactionError(`${t.id}: satışta miktar/fiyat eksik`);
        const held = p.lots.reduce((s, l) => s + l.quantity, 0);
        if (t.quantity > held + EPS) throw new TransactionError(`${t.id}: eldeki miktardan fazla satış (${t.quantity} > ${held})`);
        let remaining = t.quantity;
        let costTRY = 0, costUSD = 0;
        while (remaining > EPS) {
          const lot = p.lots[0]!;
          const used = Math.min(lot.quantity, remaining);
          costTRY += used * lot.unitCostTRY;
          costUSD += used * lot.unitCostUSD;
          lot.quantity -= used;
          remaining -= used;
          if (lot.quantity <= EPS) p.lots.shift();
        }
        const net = t.quantity * t.price - commission;
        p.realized.proceedsTRY += toTRY(net);
        p.realized.proceedsUSD += toUSD(net);
        p.realized.costTRY += costTRY;
        p.realized.costUSD += costUSD;
        p.realized.pnlTRY += toTRY(net) - costTRY;
        p.realized.pnlUSD += toUSD(net) - costUSD;
        p.fees.commissionTRY += toTRY(commission);
        p.fees.commissionUSD += toUSD(commission);
        break;
      }
      case 'dividend':
      case 'coupon':
      case 'interest':
        p.income.grossTRY += toTRY(t.amount ?? 0);
        p.income.grossUSD += toUSD(t.amount ?? 0);
        break;
      case 'tax_withheld':
        p.income.taxTRY += toTRY(Math.abs(t.amount ?? 0));
        p.income.taxUSD += toUSD(Math.abs(t.amount ?? 0));
        break;
      case 'fee':           // işlem dışı ücret: maliyete girmez, getiriden düşülür (saklama ile aynı kova)
      case 'custody_fee':
        p.fees.custodyTRY += toTRY(Math.abs(t.amount ?? 0));
        p.fees.custodyUSD += toUSD(Math.abs(t.amount ?? 0));
        break;
      case 'deposit':
      case 'withdrawal':
        break; // nakit bakiyeleri CashBalance ile tutulur
    }
  }

  for (const p of positions.values()) {
    p.quantity = p.lots.reduce((s, l: Lot) => s + l.quantity, 0);
    p.costNative = p.lots.reduce((s, l) => s + l.quantity * l.unitCost, 0);
    p.costTRY = p.lots.reduce((s, l) => s + l.quantity * l.unitCostTRY, 0);
    p.costUSD = p.lots.reduce((s, l) => s + l.quantity * l.unitCostUSD, 0);
  }
  return positions;
}
