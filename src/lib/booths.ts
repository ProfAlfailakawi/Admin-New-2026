/**
 * المعارض والبوثات: حساب المباع والتالف والمنتقل، وتوليد فاتورة يومية لكل معرض.
 *
 * القاعدة: كل ما أُخذ يُعتبر مباعاً، إلا ما سُجّل «باقي ينفع بكرة» أو «تالف».
 * الفواتير تبدأ بـ INV- فتدخل في المبيعات وحساب المورّدين مثل أي فاتورة مدفوعة،
 * والمعرض يبقى مصدر الحقيقة: syncBoothInvoices يعيد توليدها من جديد في أي وقت.
 */
import type { AppState, Booth, BoothDay, BoothExpenseRule, BoothLine, Expense, ExpenseRecurrence, Invoice } from '../types';

export const BOOTH_CUSTOMER_ID = 'EXPO-BOOTH';
export const BOOTH_INVOICE_PREFIX = 'INV-EXPO-';
export const BOOTH_EXPENSE_PREFIX = 'EXP-EXPO-';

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

/** استحقاق واحد لمصروف متكرر: يوم دفعة (يومي) أو شهر (شهري). */
export interface ExpenseOccurrence {
  /** YYYY-MM-DD لليومي، YYYY-MM للشهري. */
  key: string;
  date: string;
  /** مبلغ القاعدة الساري في ذلك اليوم (قبل أي تعديل ليوم بعينه). */
  rate: number;
  amount: number;
  /** يومي: مبلغ هذا اليوم معدّل يدوياً. */
  overridden: boolean;
  /** يومي: هذا اليوم مستثنى فلا يُحسب. */
  skipped: boolean;
}

export interface RecurringExpense {
  rule: BoothExpenseRule;
  occurrences: ExpenseOccurrence[];
  /** عدد الأيام أو الشهور المحسوبة فعلاً. */
  count: number;
  total: number;
}

export interface BoothSummary {
  days: DayResult[];
  /** ما بقي صالحاً ولم يُستخدم بعد. لا يُحسب بيعاً ولا خسارة حتى يتقرر مصيره. */
  carry: Record<string, { name: string; qty: number; price: number; cost: number }>;
  carryQty: number;
  revenue: number;
  cost: number;
  spoiledCost: number;
  /** مصاريف «مرة وحدة» فقط. */
  expenses: Expense[];
  /** المصاريف اليومية والشهرية مع تفصيل كل استحقاق. */
  recurring: RecurringExpense[];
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

/* ── المصاريف اليومية والشهرية ─────────────────────────────────────────────
 * القاعدة تُحفظ في المعرض (booth.expenseRules)، واستحقاقاتها تُشتق منها هنا فقط.
 * syncBoothExpenses يكتبها في المصروفات بأرقام ثابتة (مثل فواتير المعارض) لتظهر في
 * المصروفات والتقارير وحساب السيولة بتاريخها، وsummarizeBooth يحسبها من الدالة نفسها
 * ويتجاهل السجلات المولَّدة، فلا يُحسب أي مبلغ مرتين.
 */

const pad = (n: number) => String(n).padStart(2, '0');
/** المنطقة الزمنية للنشاط. المفاتيح والأرقام لا تتغير مهما كانت منطقة الجهاز. */
export const BUSINESS_TZ = 'Asia/Kuwait';
const kuwaitDay = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
/** اليوم YYYY-MM-DD بتوقيت الكويت. */
export const dayKey = (d: Date | string) => {
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return '';
  const parts = Object.fromEntries(kuwaitDay.formatToParts(x).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
/** ظهر اليوم بتوقيت الكويت (+03:00، بلا توقيت صيفي). */
export const noonOf = (key: string) => new Date(`${key}T12:00:00+03:00`).toISOString();

export const expenseRecurrence = (e: Pick<Expense, 'recurrence'>): ExpenseRecurrence => e.recurrence || 'once';

/** آخر يوم يُحسب فيه المصروف: يوم التسكير إن كان المعرض مسكّراً، وإلا اليوم. */
export const accrualEnd = (booth: Booth, now: Date | string = new Date()) =>
  dayKey(booth.status === 'closed' && booth.closedAt ? booth.closedAt : now);

/** يوم الافتتاح: الأقدم بين إنشاء المعرض وأول يوم مسجّل فيه. */
export const openingDay = (booth: Booth) => {
  const first = activeDays(booth)[0];
  const keys = [booth.createdAt, first?.date].filter(Boolean).map(d => dayKey(d as string)).filter(Boolean);
  return keys.sort()[0] || '';
};

/**
 * هل كان المعرض مفتوحاً في هذا اليوم؟ مفتوح من يوم الافتتاح حتى نهاية الحساب، إلا الأيام
 * الواقعة بين تسكير وإعادة فتح (booth.closures). يوم التسكير ويوم إعادة الفتح محسوبان مفتوحين.
 * المعارض القديمة بلا closures تبقى كما هي.
 */
export const isOpenOn = (booth: Booth, key: string, now: Date | string = new Date()) => {
  const start = openingDay(booth);
  if (!start || key < start || key > accrualEnd(booth, now)) return false;
  return !(booth.closures || []).some(c => key > c.closedOn && key < c.reopenedOn);
};

/** إعادة فتح معرض مسكّر: تُحفظ فترة التسكير فلا يُحسب عليها أي مصروف. */
export function reopenBooth(booth: Booth, now: Date | string = new Date()): Booth {
  const closedOn = booth.closedAt ? dayKey(booth.closedAt) : '';
  const reopenedOn = dayKey(now);
  const closures = closedOn && reopenedOn > closedOn
    ? [...(booth.closures || []), { closedOn, reopenedOn }]
    : booth.closures;
  return { ...booth, status: 'open', closedAt: '', ...(closures ? { closures } : {}) };
}

/** مبلغ القاعدة الساري في يوم معيّن: آخر تغيير بدأ في هذا اليوم أو قبله، وإلا المبلغ الأصلي. */
export const ruleAmountOn = (rule: Pick<BoothExpenseRule, 'amount' | 'amounts'>, key: string) => {
  let value = num(rule.amount);
  let from = '';
  for (const change of rule.amounts || []) {
    if (change.from <= key && change.from >= from) { value = num(change.amount); from = change.from; }
  }
  return round3(value);
};

/** يغيّر مبلغ القاعدة من يوم `from` وما بعده دون أن يمسّ ما قبله. */
export function changeRuleAmount(rule: BoothExpenseRule, amount: number, from: string): BoothExpenseRule {
  if (round3(amount) === ruleAmountOn(rule, from)) return rule;
  const amounts = (rule.amounts || []).filter(c => c.from !== from);
  amounts.push({ from, amount: round3(amount) });
  amounts.sort((a, b) => a.from.localeCompare(b.from));
  return { ...rule, amounts };
}

/** كل استحقاقات قاعدة واحدة حتى `now` أو حتى التسكير. المصدر الوحيد لهذا الحساب. */
export function ruleOccurrences(booth: Booth, rule: BoothExpenseRule, now: Date | string = new Date()): ExpenseOccurrence[] {
  const open = (key: string) => isOpenOn(booth, key, now);
  if (rule.kind === 'daily') {
    const skip = new Set(rule.skipDays || []);
    const keys = Array.from(new Set(activeDays(booth).map(d => dayKey(d.date)))).filter(open).sort();
    return keys.map(key => {
      const rate = ruleAmountOn(rule, key);
      const custom = rule.dayAmounts?.[key];
      const overridden = custom !== undefined && custom !== null && Number.isFinite(Number(custom)) && round3(num(custom)) !== rate;
      const skipped = skip.has(key);
      return { key, date: noonOf(key), rate, amount: skipped ? 0 : (overridden ? round3(num(custom)) : rate), overridden, skipped };
    });
  }
  // شهري: مرة لكل شهر يبدأ والمعرض مفتوح، ومعه شهر الافتتاح (يُحسب من يوم الافتتاح).
  const start = openingDay(booth);
  const end = accrualEnd(booth, now);
  if (!start || start > end) return [];
  const out: ExpenseOccurrence[] = [];
  let y = Number(start.slice(0, 4));
  let m = Number(start.slice(5, 7));
  const endMonth = end.slice(0, 7);
  for (let guard = 0; guard < 600; guard++) {
    const key = `${y}-${pad(m)}`;
    if (key > endMonth) break;
    const day = key === start.slice(0, 7) ? start : `${key}-01`;
    if (open(day)) {
      const rate = ruleAmountOn(rule, day);
      out.push({ key, date: noonOf(day), rate, amount: rate, overridden: false, skipped: false });
    }
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

export function recurringExpenses(booth: Booth, now: Date | string = new Date()): RecurringExpense[] {
  return (booth.expenseRules || []).map(rule => {
    const occurrences = ruleOccurrences(booth, rule, now);
    const charged = occurrences.filter(o => !o.skipped);
    return { rule, occurrences, count: charged.length, total: round3(charged.reduce((a, o) => a + o.amount, 0)) };
  });
}

/** سجلات المصروفات المولَّدة لمعرض: سجل لكل يوم أو شهر محسوب، برقم ثابت. */
export function boothRecurringExpenseRecords(booth: Booth, now: Date | string = new Date()): Expense[] {
  return recurringExpenses(booth, now).flatMap(({ rule, occurrences }) => occurrences
    .filter(o => !o.skipped && o.amount > 0)
    .map((o): Expense => ({
      id: `${BOOTH_EXPENSE_PREFIX}${rule.id}-${o.key}`,
      description: `${rule.description} · ${booth.name}`,
      category: 'معارض',
      amount: o.amount,
      paymentMethod: rule.paymentMethod || 'KNet',
      date: o.date,
      createdAt: rule.createdAt,
      boothId: booth.id,
      recurrence: rule.kind,
      ruleId: rule.id,
    })));
}

export function summarizeBooth(booth: Booth, expenses: Expense[] = [], now: Date | string = new Date()): BoothSummary {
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

  // السجلات المولَّدة لا تُحسب هنا: الاستحقاقات تُشتق من القواعد مباشرة.
  const own = boothExpenses(expenses, booth.id)
    .filter(e => !e.ruleId)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const recurring = recurringExpenses(booth, now);
  const total = (pick: (d: DayResult) => number) => round3(days.reduce((a, d) => a + pick(d), 0));
  const revenue = total(d => d.revenue);
  const cost = total(d => d.cost);
  const spoiledCost = total(d => d.spoiledCost);
  const expensesTotal = round3(
    own.reduce((a, e) => a + Math.abs(Number(e.amount) || 0), 0) + recurring.reduce((a, r) => a + r.total, 0),
  );

  return {
    days,
    carry,
    carryQty: Object.values(carry).reduce((a, c) => a + c.qty, 0),
    revenue,
    cost,
    spoiledCost,
    expenses: own,
    recurring,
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

const EXPENSE_KEYS: (keyof Expense)[] = ['description', 'category', 'amount', 'paymentMethod', 'date', 'boothId', 'recurrence', 'ruleId'];
const sameExpense = (a: Expense, b: Expense) => EXPENSE_KEYS.every(k => a[k] === b[k]);

/**
 * يطابق المصاريف اليومية والشهرية المحفوظة مع قواعد المعارض حتى `now`.
 * يعيد الحالة نفسها إن لم يتغير شيء، فتشغيله مرتين لا يكرر شيئاً.
 */
export function syncBoothExpenses(state: AppState, ids?: string[], now: Date | string = new Date()): AppState {
  const booths = (state.booths || []).filter(b => !ids || ids.includes(b.id));
  if (!booths.length) return state;
  const scope = new Set(booths.map(b => b.id));
  const wanted = new Map<string, Expense>();
  booths.filter(b => !b.isDeleted).forEach(booth => {
    boothRecurringExpenseRecords(booth, now).forEach(e => wanted.set(e.id, e));
  });

  let changed = false;
  const expenses: Expense[] = [];
  for (const expense of state.expenses || []) {
    const ours = (!!expense.ruleId && scope.has(expense.boothId || '')) || wanted.has(expense.id);
    if (!ours) { expenses.push(expense); continue; }
    const next = wanted.get(expense.id);
    if (!next) { changed = true; continue; }
    wanted.delete(expense.id);
    if (sameExpense(expense, next)) expenses.push(expense);
    else { changed = true; expenses.push({ ...expense, ...next, updatedAt: new Date(now).toISOString() }); }
  }
  if (wanted.size) { changed = true; expenses.push(...wanted.values()); }
  return changed ? { ...state, expenses } : state;
}
