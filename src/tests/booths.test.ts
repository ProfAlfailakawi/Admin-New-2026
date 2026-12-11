import { describe, expect, it } from 'vitest';
import { closeBooth, ruleOccurrences, summarizeBooth, syncBoothExpenses, syncBoothInvoices } from '../lib/booths';
import { computeInvoiceCost, computeInvoiceSubtotal } from '../lib/invoice-calculations';
import type { AppState, Booth, BoothExpenseRule, BoothLine, Expense } from '../types';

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

describe('booth expense types', () => {
  const NOW = '2026-12-20T12:00:00';
  const at = (key: string) => `${key}T12:00:00`;
  const rule = (over: Partial<BoothExpenseRule> = {}): BoothExpenseRule =>
    ({ id: 'r1', description: 'عمالة', kind: 'daily', amount: 15, createdAt: at('2026-12-01'), ...over });
  /** معرض بأيام دفعات في التواريخ المعطاة. */
  const expo = (dates: string[], over: Partial<Booth> = {}): Booth => ({
    id: 'b1', name: 'الأفنيوز', status: 'open', createdAt: at(dates[0] || '2026-12-01'), updatedAt: '',
    days: dates.map((d, i) => ({ id: `d${i + 1}`, date: at(d), lines: [line()] })),
    ...over,
  });
  const twelve = Array.from({ length: 12 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
  const once = (amount: number, over: Partial<Expense> = {}): Expense =>
    ({ id: `e${amount}`, boothId: 'b1', description: 'تغليف · الأفنيوز', category: 'معارض', amount, paymentMethod: 'KNet', date: at('2026-12-02'), ...over });
  const boothTotalInExpenses = (s: AppState) =>
    s.expenses.filter(e => e.boothId === 'b1').reduce((a, e) => a + e.amount, 0);

  it('one-time: counted once, exactly as entered', () => {
    const s = summarizeBooth(expo(twelve), [once(7, { recurrence: 'once' })], NOW);
    expect([s.expenses.length, s.recurring.length, s.expensesTotal]).toEqual([1, 0, 7]);
  });

  it('legacy expenses with no type stay one-time and need no migration', () => {
    const legacy = { id: 'old', boothId: 'b1', amount: 20 } as Expense;
    const s = summarizeBooth(expo(twelve), [legacy], NOW);
    expect([s.expenses[0].id, s.expensesTotal]).toEqual(['old', 20]);
    const st = { booths: [expo(twelve)], expenses: [legacy], invoices: [] } as unknown as AppState;
    expect(syncBoothExpenses(st, undefined, NOW)).toBe(st);
  });

  it('daily: amount × days that have a payment', () => {
    const s = summarizeBooth(expo(twelve, { expenseRules: [rule()] }), [], NOW);
    expect([s.recurring[0].count, s.recurring[0].total, s.expensesTotal]).toEqual([12, 180, 180]);
  });

  it('daily: a deleted payment day is not charged, and two payments on one day count once', () => {
    const b = expo(['2026-12-01', '2026-12-02', '2026-12-03'], { expenseRules: [rule()] });
    b.days[2].isDeleted = true;
    b.days.push({ id: 'd9', date: '2026-12-01T18:00:00', lines: [line()] });
    expect(summarizeBooth(b, [], NOW).recurring[0].total).toBe(30);
  });

  it('daily: one day overridden', () => {
    const b = expo(twelve, { expenseRules: [rule({ dayAmounts: { '2026-12-05': 10 } })] });
    const [r] = summarizeBooth(b, [], NOW).recurring;
    expect([r.count, r.total]).toEqual([12, 175]);
    expect(r.occurrences.find(o => o.key === '2026-12-05')).toMatchObject({ amount: 10, overridden: true });
  });

  it('daily: an excluded day is not charged', () => {
    const b = expo(twelve, { expenseRules: [rule({ skipDays: ['2026-12-05'] })] });
    const [r] = summarizeBooth(b, [], NOW).recurring;
    expect([r.count, r.total, r.occurrences.length]).toEqual([11, 165, 12]);
  });

  it('monthly: once per calendar month across month and year boundaries', () => {
    const b = expo(['2026-11-03'], { expenseRules: [rule({ kind: 'monthly', amount: 120 })] });
    const keys = ruleOccurrences(b, b.expenseRules![0], '2027-02-01T09:00:00').map(o => o.key);
    expect(keys).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(summarizeBooth(b, [], '2027-02-01T09:00:00').expensesTotal).toBe(480);
  });

  it('monthly: opening month counts even mid-month; a mid-month close stops the next months', () => {
    const b = expo(['2026-10-20'], { expenseRules: [rule({ kind: 'monthly', amount: 100 })] });
    const closed = { ...b, status: 'closed' as const, closedAt: at('2026-11-05') };
    const occ = ruleOccurrences(closed, closed.expenseRules![0], NOW);
    expect(occ.map(o => o.key)).toEqual(['2026-10', '2026-11']);
    expect(occ[0].date.slice(0, 10)).toBe(new Date(at('2026-10-20')).toISOString().slice(0, 10));
    expect(summarizeBooth(closed, [], NOW).expensesTotal).toBe(200);
  });

  it('accrual stops at close: later payment days and months are not charged', () => {
    const b = expo(twelve, {
      status: 'closed', closedAt: at('2026-12-06'),
      expenseRules: [rule(), rule({ id: 'r2', kind: 'monthly', amount: 120, description: 'إيجار البوث' })],
    });
    const s = summarizeBooth(b, [], '2027-03-01T12:00:00');
    expect(s.recurring.map(r => [r.count, r.total])).toEqual([[6, 90], [1, 120]]);
    // فتحه من جديد يكمل الحساب.
    const reopened = summarizeBooth({ ...b, status: 'open', closedAt: '' }, [], NOW);
    expect(reopened.recurring.map(r => r.count)).toEqual([12, 1]);
  });

  it('no duplication: booth total and the expenses list agree, and syncing again changes nothing', () => {
    const b = expo(twelve, {
      expenseRules: [
        rule({ dayAmounts: { '2026-12-05': 10 }, skipDays: ['2026-12-06'] }),
        rule({ id: 'r2', kind: 'monthly', amount: 120, description: 'إيجار البوث' }),
      ],
    });
    const st = { booths: [b], expenses: [once(7), { id: 'other', amount: 50 } as Expense], invoices: [] } as unknown as AppState;
    const synced = syncBoothExpenses(st, undefined, NOW);
    const summary = summarizeBooth(b, synced.expenses, NOW);
    // 15×10 + 10 (معدّل) + 0 (مستثنى) + 120 + 7
    expect(summary.expensesTotal).toBe(287);
    expect(boothTotalInExpenses(synced)).toBe(287);
    expect(synced.expenses.filter(e => e.ruleId)).toHaveLength(12);
    expect(new Set(synced.expenses.map(e => e.id)).size).toBe(synced.expenses.length);
    expect(syncBoothExpenses(synced, undefined, NOW)).toBe(synced);
    expect(synced.expenses.find(e => e.id === 'other')).toBeTruthy();
    // تكرار سجل مولَّد (مزامنة من جهازين) يُزال.
    const doubled = { ...synced, expenses: [...synced.expenses, synced.expenses.find(e => e.ruleId)!] };
    expect(boothTotalInExpenses(syncBoothExpenses(doubled, undefined, NOW))).toBe(287);
  });

  it('keeps the stored records in step with edits, a new month, and deletion', () => {
    const b = expo(['2026-11-25'], { expenseRules: [rule({ kind: 'monthly', amount: 100 })] });
    const st = { booths: [b], expenses: [], invoices: [] } as unknown as AppState;
    const nov = syncBoothExpenses(st, undefined, '2026-11-30T12:00:00');
    expect(boothTotalInExpenses(nov)).toBe(100);
    const dec = syncBoothExpenses(nov, undefined, NOW);
    expect(boothTotalInExpenses(dec)).toBe(200);
    const pricier = syncBoothExpenses({ ...dec, booths: [{ ...b, expenseRules: [rule({ kind: 'monthly', amount: 150 })] }] }, undefined, NOW);
    expect(boothTotalInExpenses(pricier)).toBe(300);
    const noRule = syncBoothExpenses({ ...pricier, booths: [{ ...b, expenseRules: [] }] }, undefined, NOW);
    expect(noRule.expenses).toHaveLength(0);
    const deleted = syncBoothExpenses({ ...pricier, booths: [{ ...b, isDeleted: true }] }, undefined, NOW);
    expect(deleted.expenses).toHaveLength(0);
  });
});
