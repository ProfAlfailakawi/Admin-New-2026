/**
 * المعارض والبوثات: حساب المباع والتالف والمنتقل، وتوليد فاتورة يومية لكل معرض.
 *
 * القاعدة: كل ما أُخذ يُعتبر مباعاً، إلا ما سُجّل «باقي ينفع بكرة» أو «تالف».
 * الفواتير تبدأ بـ INV- فتدخل في المبيعات وحساب المورّدين مثل أي فاتورة مدفوعة،
 * والمعرض يبقى مصدر الحقيقة: syncBoothInvoices يعيد توليدها من جديد في أي وقت.
 */
import type { AppState, Booth, BoothDay, BoothLine, Expense, Invoice } from '../types';

export const BOOTH_CUSTOMER_ID = 'EXPO-BOOTH';
export const BOOTH_INVOICE_PREFIX = 'INV-EXPO-';

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
export const round3 = (v: number) => Math.round((v + Number.EPSILON) * 1000) / 1000;

export interface DayLineResult extends BoothLine {
  carriedIn: number;
  available: number;
  sold: number;
}

export interface DayResult {
  day: BoothDay;
  lines: DayLineResult[];
  revenue: number;
  cost: number;
  spoiledCost: number;
  sold: number;
  spoiled: number;
}

export interface BoothSummary {
  days: DayResult[];
  /** ما بقي صالحاً ولم يُستخدم بعد. لا يُحسب بيعاً ولا خسارة حتى يتقرر مصيره. */
  carry: Record<string, { name: string; qty: number; price: number; cost: number }>;
  carryQty: number;
  revenue: number;
  cost: number;
  spoiledCost: number;
  expenses: Expense[];
  expensesTotal: number;
  profit: number;
  sold: number;
  spoiled: number;
  products: { productId: string; name: string; sold: number; spoiled: number; revenue: number; profit: number }[];
}

export const activeDays = (booth: Booth) =>
  (booth.days || [])
    .map((day, index) => ({ day, index }))
    .filter(({ day }) => !day.isDeleted)
    .sort((a, b) => a.day.date.localeCompare(b.day.date) || a.index - b.index)
    .map(({ day }) => day);

export const boothExpenses = (expenses: Expense[] | undefined, boothId: string) =>
  (expenses || []).filter(e => e.boothId === boothId);

export function summarizeBooth(booth: Booth, expenses: Expense[] = []): BoothSummary {
  const carry: BoothSummary['carry'] = {};
  const products = new Map<string, BoothSummary['products'][number]>();

  const days = activeDays(booth).map((day): DayResult => {
    const lines = day.lines.map((line): DayLineResult => {
      const carriedIn = carry[line.productId]?.qty || 0;
      const available = num(line.taken) + carriedIn;
      const spoiled = Math.min(num(line.spoiled), available);
      const kept = Math.min(num(line.kept), available - spoiled);
      const sold = available - spoiled - kept;
      if (kept > 0) carry[line.productId] = { name: line.name, qty: kept, price: num(line.price), cost: num(line.cost) };
      else delete carry[line.productId];

      const p = products.get(line.productId)
        || { productId: line.productId, name: line.name, sold: 0, spoiled: 0, revenue: 0, profit: 0 };
      p.sold += sold;
      p.spoiled += spoiled;
      p.revenue = round3(p.revenue + sold * num(line.price));
      p.profit = round3(p.profit + sold * (num(line.price) - num(line.cost)) - spoiled * num(line.cost));
      products.set(line.productId, p);

      return { ...line, carriedIn, available, sold, spoiled, kept };
    });
    return {
      day,
      lines,
      revenue: round3(lines.reduce((a, l) => a + l.sold * num(l.price), 0)),
      cost: round3(lines.reduce((a, l) => a + l.sold * num(l.cost), 0)),
      spoiledCost: round3(lines.reduce((a, l) => a + l.spoiled * num(l.cost), 0)),
      sold: lines.reduce((a, l) => a + l.sold, 0),
      spoiled: lines.reduce((a, l) => a + l.spoiled, 0),
    };
  });

  const own = boothExpenses(expenses, booth.id).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const total = (pick: (d: DayResult) => number) => round3(days.reduce((a, d) => a + pick(d), 0));
  const revenue = total(d => d.revenue);
  const cost = total(d => d.cost);
  const spoiledCost = total(d => d.spoiledCost);
  const expensesTotal = round3(own.reduce((a, e) => a + Math.abs(Number(e.amount) || 0), 0));

  return {
    days,
    carry,
    carryQty: Object.values(carry).reduce((a, c) => a + c.qty, 0),
    revenue,
    cost,
    spoiledCost,
    expenses: own,
    expensesTotal,
    profit: round3(revenue - cost - spoiledCost - expensesTotal),
    sold: days.reduce((a, d) => a + d.sold, 0),
    spoiled: days.reduce((a, d) => a + d.spoiled, 0),
    products: Array.from(products.values()).sort((a, b) => b.sold - a.sold),
  };
}

/** عند التسكير: ما بقي بدون قرار إمّا تالف أو انباع. يُكتب على آخر سطر لكل صنف. */
export function closeBooth(booth: Booth, leftover: 'spoiled' | 'sold', now = new Date().toISOString()): Booth {
  const { carry } = summarizeBooth(booth);
  const pending = new Map(Object.entries(carry).map(([id, c]) => [id, c.qty]));
  const ordered = activeDays(booth);
  const patched = new Map<string, BoothDay>();

  for (let i = ordered.length - 1; i >= 0 && pending.size; i--) {
    const day = ordered[i];
    const lines = [...day.lines];
    for (let j = lines.length - 1; j >= 0; j--) {
      const line = lines[j];
      const qty = pending.get(line.productId);
      if (qty === undefined) continue;
      pending.delete(line.productId);
      lines[j] = { ...line, kept: 0, spoiled: num(line.spoiled) + (leftover === 'spoiled' ? qty : 0) };
    }
    patched.set(day.id, { ...day, lines });
  }

  return {
    ...booth,
    status: 'closed',
    closedAt: now,
    updatedAt: now,
    days: booth.days.map(d => patched.get(d.id) || d),
  };
}

export function boothDayInvoice(booth: Booth, result: DayResult): Invoice | null {
  const items = result.lines.flatMap(line => {
    const base = { productId: line.productId, costAtTime: num(line.cost) };
    const out = [];
    if (line.sold > 0) out.push({ ...base, name: line.name, productName: line.name, quantity: line.sold, priceAtTime: num(line.price) });
    if (line.spoiled > 0) {
      const name = `${line.name} (تالف)`;
      out.push({ ...base, name, productName: name, quantity: line.spoiled, priceAtTime: 0, itemNotes: 'تالف' });
    }
    return out;
  });
  if (!items.length) return null;

  const totalCost = round3(result.cost + result.spoiledCost);
  return {
    id: `${BOOTH_INVOICE_PREFIX}${result.day.id}`,
    customerId: BOOTH_CUSTOMER_ID,
    customerName: `معرض: ${booth.name}`,
    customerPhone: '',
    items,
    deliveryFee: 0,
    deliveryType: 'free',
    gatewayFee: 0,
    paymentMethod: 'KNet',
    paymentStatus: 'paid',
    status: 'تم الدفع',
    date: result.day.date,
    totalAmount: result.revenue,
    totalCost,
    profit: round3(result.revenue - totalCost),
    discount: 0,
    notes: `مبيعات ${booth.name}`,
    boothId: booth.id,
  } as unknown as Invoice;
}

const sameInvoice = (a: any, b: any) =>
  a.date === b.date && a.customerName === b.customerName && a.totalAmount === b.totalAmount
  && a.totalCost === b.totalCost && JSON.stringify(a.items) === JSON.stringify(b.items);

/**
 * يطابق فواتير المعارض مع المعارض نفسها. يعيد الحالة نفسها إن لم يتغير شيء.
 * `ids` تحدّ المطابقة بمعارض معيّنة.
 */
export function syncBoothInvoices(state: AppState, ids?: string[]): AppState {
  const booths = (state.booths || []).filter(b => !ids || ids.includes(b.id));
  if (!booths.length) return state;
  const scope = new Set(booths.map(b => b.id));
  const wanted = new Map<string, Invoice>();
  booths.filter(b => !b.isDeleted).forEach(booth => {
    summarizeBooth(booth).days.forEach(result => {
      const invoice = boothDayInvoice(booth, result);
      if (invoice) wanted.set(invoice.id, invoice);
    });
  });

  let changed = false;
  const invoices: Invoice[] = [];
  for (const invoice of state.invoices || []) {
    // يُطابق بالرقم أيضاً: استيراد Excel قد يُسقط boothId.
    const ours = scope.has((invoice as any).boothId) || wanted.has(invoice.id);
    if (!ours) { invoices.push(invoice); continue; }
    const next = wanted.get(invoice.id);
    if (!next) { changed = true; continue; }
    wanted.delete(invoice.id);
    if (sameInvoice(invoice, next)) invoices.push(invoice);
    else { changed = true; invoices.push(next); }
  }
  if (wanted.size) { changed = true; invoices.push(...wanted.values()); }
  return changed ? { ...state, invoices } : state;
}
