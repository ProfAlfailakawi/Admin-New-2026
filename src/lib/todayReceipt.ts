/**
 * «إيصال اليوم» — the three numbers the owner reads first on opening the dashboard.
 * Read-only over the invoice list: never touches payment, checkout or invoice logic.
 * The day is the Kuwait calendar day (UTC+3), the same day the invoice log uses.
 */
import { getKuwaitDateInputValue, getKuwaitDayRange, resolveInvoiceDisplayDate, coerceDateValue } from './utils';

export interface TodayReceipt {
  /** Invoices issued today (deleted ones excluded). */
  count: number;
  /** Sum of today's invoice totals, in KWD. */
  total: number;
  /** Time of the latest invoice today, as an ISO string, or null. */
  lastAt: string | null;
}

export function buildTodayReceipt(invoices: readonly any[] | undefined, now: Date = new Date()): TodayReceipt {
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
    const amount = Number(inv.totalAmount);
    if (Number.isFinite(amount)) out.total += amount;
    if (t > last) { last = t; out.lastAt = d.toISOString(); }
  }
  out.total = Math.round(out.total * 1000) / 1000;
  return out;
}
