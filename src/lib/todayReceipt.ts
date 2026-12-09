/**
 * «إيصال اليوم» — the three numbers the owner reads first on opening the dashboard.
 * Read-only over the invoice list: never touches payment, checkout or invoice logic.
 * The day is the Kuwait calendar day (UTC+3), the same day the invoice log uses.
 * «مبيعات اليوم» counts paid invoices only, with the dashboard's own paid rule and total
 * (Dashboard.tsx «مدار النبض»: isPaidStatus …, computeInvoiceTotal).
 */
import { getKuwaitDateInputValue, getKuwaitDayRange, resolveInvoiceDisplayDate, coerceDateValue } from './utils';
import { isPaidStatus, isCancelledStatus, isFailedStatus } from './status-utils';
import { computeInvoiceTotal } from './invoice-calculations';

export interface TodayReceipt {
  /** Invoices issued today (deleted ones excluded). */
  count: number;
  /** Sum of today's PAID invoice totals, in KWD (the dashboard's paid rule). */
  total: number;
  /** Time of the latest invoice today, as an ISO string, or null. */
  lastAt: string | null;
}

/** The dashboard's paid rule for sales (Dashboard.tsx, same expression). */
export function isPaidForSales(inv: any): boolean {
  return (isPaidStatus(inv.paymentStatus) || (inv.paymentStatus === undefined && !isCancelledStatus(inv.status) && !isFailedStatus(inv.status)))
    && !String(inv.status).includes('تجميع القطية') && inv.paymentStatus !== 'split_pending' && inv.status !== 'split_pending';
}

/** The Kuwait calendar day of `now` (YYYY-MM-DD): the receipt and its date roll over when this changes. */
export const kuwaitDayKey = (now: Date = new Date()) => getKuwaitDateInputValue(now);

export function buildTodayReceipt(invoices: readonly any[] | undefined, now: Date = new Date(), products: readonly any[] = []): TodayReceipt {
  const range = getKuwaitDayRange(getKuwaitDateInputValue(now));
  const out: TodayReceipt = { count: 0, total: 0, lastAt: null };
  if (!range || !Array.isArray(invoices)) return out;
  let last = -Infinity;
  for (const inv of invoices) {
    if (!inv || inv.isDeleted) continue;
    const d = coerceDateValue(resolveInvoiceDisplayDate(inv));
    if (!d) continue;
    const t = d.getTime();
    if (t < range.start || t > range.end) continue;
    out.count += 1;
    if (isPaidForSales(inv)) {
      const amount = computeInvoiceTotal(inv, products as any[]);
      if (Number.isFinite(amount)) out.total += amount;
    }
    if (t > last) { last = t; out.lastAt = d.toISOString(); }
  }
  out.total = Math.round(out.total * 1000) / 1000;
  return out;
}
