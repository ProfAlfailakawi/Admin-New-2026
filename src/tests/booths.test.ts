import { describe, expect, it } from 'vitest';
import { closeBooth, summarizeBooth, syncBoothInvoices } from '../lib/booths';
import { computeInvoiceCost, computeInvoiceSubtotal } from '../lib/invoice-calculations';
import type { AppState, Booth, BoothLine } from '../types';

const line = (over: Partial<BoothLine> = {}): BoothLine =>
  ({ productId: 'g', name: 'ورق عنب', taken: 20, price: 5, cost: 3, kept: 0, spoiled: 0, ...over });
const booth = (...days: BoothLine[][]): Booth => ({
  id: 'b1', name: 'الأفنيوز', status: 'open', createdAt: '', updatedAt: '',
  days: days.map((lines, i) => ({ id: `d${i + 1}`, date: `2026-12-0${i + 1}T09:00:00.000Z`, lines })),
});
const state = (b: Booth): AppState => ({ booths: [b], invoices: [], expenses: [], products: [] } as unknown as AppState);

describe('booths', () => {
  it('counts everything taken as sold, and expenses reduce profit', () => {
    const s = summarizeBooth(booth([line()]), [{ id: 'e', boothId: 'b1', amount: 15 } as any, { id: 'x', amount: 99 } as any]);
    expect([s.sold, s.revenue, s.cost, s.expensesTotal, s.profit]).toEqual([20, 100, 60, 15, 25]);
  });

  it('moves the usable leftover to the next day without counting it twice', () => {
    const s = summarizeBooth(booth([line({ kept: 1 })], [line()]));
    expect(s.days.map(d => d.sold)).toEqual([19, 21]);
    expect(s.carryQty).toBe(0);
    expect(s.cost).toBe(120);
  });

  it('charges spoiled food as cost, not as a sale', () => {
    const s = summarizeBooth(booth([line({ spoiled: 1 })]));
    expect([s.sold, s.revenue, s.spoiledCost, s.profit]).toEqual([19, 95, 3, 35]);
  });

  it('settles the pending leftover on close', () => {
    const open = booth([line({ kept: 2 })]);
    expect(summarizeBooth(open).carryQty).toBe(2);
    expect(summarizeBooth(closeBooth(open, 'spoiled')).spoiled).toBe(2);
    expect(summarizeBooth(closeBooth(open, 'sold')).sold).toBe(20);
  });

  it('keeps one paid invoice per day that matches the booth, and is idempotent', () => {
    const once = syncBoothInvoices(state(booth([line({ spoiled: 1 })])));
    const [inv] = once.invoices;
    expect(inv.id).toBe('INV-EXPO-d1');
    expect(computeInvoiceSubtotal(inv, [])).toBe(95);
    expect(computeInvoiceCost(inv, [])).toBe(60);
    expect(syncBoothInvoices(once)).toBe(once);
  });

  it('removes the invoices of a deleted day or booth and leaves other invoices alone', () => {
    const synced = syncBoothInvoices(state(booth([line()])));
    const withOther = { ...synced, invoices: [...synced.invoices, { id: 'INV-1' } as any] };
    const gone = syncBoothInvoices({ ...withOther, booths: [{ ...withOther.booths![0], isDeleted: true }] });
    expect(gone.invoices.map(i => i.id)).toEqual(['INV-1']);
  });
});
