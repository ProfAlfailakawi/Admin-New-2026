/**
 * قراءة للشاشات الأصلية في تطبيق Apple (apple/ios/App/App/Screens).
 *
 * الشاشات الأصلية لا تتصل بـ Firebase ولا تحمل الجلسة: تسأل الصفحة نفسها عمّا تعرضه الآن
 * (الفواتير والطلبات بعد دمج الأرشيف والسجل اللحظي) وتطلب منها رمز الدخول عند نداء الخادم.
 * هذا الملف قراءة فقط: لا يكتب شيئاً ولا يغيّر حالة. لا يحمل تكلفة أبداً، والربح للمدير وحده (الشريك لا يراه).
 * في المتصفح وأندرويد لا يقرؤه أحد، فلا أثر له.
 */
import { auth } from '../firebase';
import { getUnifiedInvoices, robustNormalize } from '../lib/utils';
import { computeAddonQuantity, computeAddonRevenue, computeInvoiceItemBasePrice, computeInvoiceProfit } from '../lib/invoice-calculations';
import { arLabel } from '../lib/arabicLabels';
import { isHiddenAsDeleted } from '../lib/invoiceDeletion';
import { isPaidStatus, isFailedStatus, isCancelledStatus } from '../lib/status-utils';
import { recordState } from '../lib/recordState';

export type NativeRole = 'admin' | 'partner';

/** One add-on of a line: name, the quantity the person chose, and its total price (0 = free), as the web detail shows it. */
export type NativeAddon = { n: string; q: number; p: number };
/**
 * n name, q quantity, p unit price (the web's computeInvoiceItemBasePrice), a add-ons,
 * note the line's own note (itemNotes), prep preparation instructions, s supplier name.
 */
export type NativeLine = { n: string; q: number; p: number; a: NativeAddon[]; note: string; prep: string; s: string };
export type NativeSplit = {
  /** traditional (القطية) | roulette (الروليت) */
  kind: string;
  participants: string[];
  payments: { name: string; phone: string; amount: number }[];
  loser: string;
};
export type NativeRecord = {
  id: string;
  /** invoice | order */
  kind: 'invoice' | 'order';
  date: string;
  customerName: string;
  customerPhone: string;
  total: number;
  deliveryFee: number;
  discount: number;
  paymentMethod: string;
  /** paid | pending | failed | cancelled */
  state: 'paid' | 'pending' | 'failed' | 'cancelled';
  statusText: string;
  deliveryType: string;
  deliveryDate: string;
  deliveryTime: string;
  address: string;
  notes: string;
  paymentLink: string;
  converted: boolean;
  linkedInvoiceId: string;
  lines: NativeLine[];
  /** Sum of every add-on of every line (the web print's addonsSubtotal). */
  addonsTotal: number;
  /** Arabic payment method (arLabel), as the web row shows it. */
  paymentLabel: string;
  /** شركة / بربح / مجاني / خاص (OrderPage wording), empty when the record has no delivery type. */
  deliveryLabel: string;
  zone: string;
  /** «قيد تجميع القطية»: the order or invoice is still collecting its split payments. */
  splitPending: boolean;
  /** Paid order with a product that has several suppliers and none was chosen yet («مدفوع – يحتاج اختيار المورد»). */
  needsSupplier: boolean;
  /** Counted in «إجمالي المبيعات» and the insights, by the web's own rule (ReportsPage isCountedPaid). */
  countedPaid: boolean;
  split: NativeSplit | null;
  /** Admin only (the web's computeInvoiceProfit). Never present for a partner. */
  profit?: number;
};

const str = (v: any): string => (v === undefined || v === null ? '' : String(v));
const num = (v: any): number => (Number.isFinite(Number(v)) ? Number(v) : 0);

function isoDate(raw: any): string {
  if (!raw) return '';
  if (typeof raw?.toDate === 'function') return raw.toDate().toISOString();
  if (typeof raw?.seconds === 'number') return new Date(raw.seconds * 1000).toISOString();
  const d = new Date(raw);
  return Number.isFinite(d.getTime()) ? d.toISOString() : str(raw);
}

function addressText(r: any): string {
  const snap = r?.deliveryAddressSnapshot || {};
  const a = r?.address && typeof r.address === 'object' ? r.address : {};
  const full = r?.fullAddress || snap.fullAddress || a.fullAddress;
  if (full) return str(full);
  const parts: [string, any][] = [
    ['', r?.area || snap.area || a.region || a.area],
    ['قطعة ', r?.block || snap.block || a.block],
    ['شارع ', r?.street || snap.street || a.street],
    ['جادة ', r?.avenue || snap.avenue || a.avenue],
    ['منزل ', r?.house || snap.house || a.house],
    ['دور ', r?.floor || snap.floor || a.floor],
    ['شقة ', r?.apartment || snap.apartment || a.apartment],
  ];
  return parts.filter(([, v]) => v).map(([p, v]) => p + str(v)).join('، ');
}

const DELIVERY_LABELS: Record<string, string> = { company: 'شركة', standard: 'بربح', free: 'مجاني', special: 'خاص', private: 'خاص' };

/** What project() needs from the rest of the page's data, built once per snapshot. */
type Lookup = {
  products: Map<string, any>;
  productList: any[];
  suppliers: Map<string, string>;
  zones: any[];
  /** Normalized product name → how many active products (suppliers) carry it. */
  nameCount: Map<string, number>;
  admin: boolean;
};

export function buildLookup(data: any, role: NativeRole | null): Lookup {
  const productList: any[] = Array.isArray(data?.products) ? data.products : [];
  const products = new Map<string, any>();
  const nameCount = new Map<string, number>();
  for (const p of productList) {
    if (p?.id) products.set(String(p.id), p);
    if (p && p.isActive !== false && p.name) {
      const k = robustNormalize(String(p.name));
      nameCount.set(k, (nameCount.get(k) || 0) + 1);
    }
  }
  const suppliers = new Map<string, string>();
  for (const s of Array.isArray(data?.suppliers) ? data.suppliers : []) if (s?.id) suppliers.set(String(s.id), str(s.name));
  return { products, productList, suppliers, zones: Array.isArray(data?.zones) ? data.zones : [], nameCount, admin: role === 'admin' };
}

const addonsOf = (it: any): any[] =>
  Array.isArray(it?.addons) ? it.addons
    : Array.isArray(it?.selectedAddons) ? it.selectedAddons
    : Array.isArray(it?.addOns) ? it.addOns
    : Array.isArray(it?.extras) ? it.extras
    : [];

function projectLine(it: any, lk: Lookup): NativeLine {
  const product = lk.products.get(str(it?.productId));
  const a: NativeAddon[] = [];
  for (const addon of addonsOf(it)) {
    if (!addon || addon.selected === false || addon.isSelected === false || addon.enabled === false) continue;
    if (computeAddonQuantity(addon, it) === 0) continue;
    const name = str(addon.name || addon.title || addon.label).trim();
    if (!name) continue;
    const userQty = addon.quantity !== undefined ? num(addon.quantity) : addon.qty !== undefined ? num(addon.qty) : 1;
    a.push({ n: name, q: userQty, p: num(computeAddonRevenue(addon, it, lk.products)) });
  }
  return {
    n: str(product?.name || it?.name || it?.productName || it?.productId),
    q: num(it?.quantity ?? it?.qty ?? 1),
    p: num(computeInvoiceItemBasePrice(it, lk.products)),
    a,
    note: str(it?.itemNotes).trim(),
    prep: str(product?.preparationInstructions || it?.preparationInstructions).trim(),
    s: product?.supplierId ? (lk.suppliers.get(str(product.supplierId)) || '') : '',
  };
}

function splitOf(r: any): NativeSplit | null {
  const kind = str(r?.splitType);
  const participants = (Array.isArray(r?.splitParticipants) ? r.splitParticipants : [])
    .map((p: any) => (p && typeof p === 'object' ? `${str(p.name) || 'مجهول'}${p.phone ? ` (${str(p.phone)})` : ''}` : str(p)).trim())
    .filter(Boolean);
  const payments = (Array.isArray(r?.splitPayments) ? r.splitPayments : [])
    .filter((p: any) => p && typeof p === 'object')
    .map((p: any) => ({ name: str(p.name) || 'مشارك', phone: str(p.phone), amount: num(p.amount) }));
  if (!participants.length && !payments.length) return null;
  return { kind, participants, payments, loser: str(r?.rouletteLoser) };
}

function zoneOf(r: any, lk: Lookup): string {
  const named = str(r?.deliveryInfo?.zoneName || r?.zoneName);
  if (named) return named;
  const region = str(r?.address?.region || r?.regionId);
  if (!region) return '';
  const zone = lk.zones.find((z: any) => z && (str(z.id) === str(r?.regionId) || str(z.name) === region));
  return zone ? str(zone.name) : '';
}

function project(r: any, kind: NativeRecord['kind'], lk: Lookup): NativeRecord {
  const items: any[] = Array.isArray(r?.items) ? r.items : [];
  const lines = items.map((it) => projectLine(it, lk));
  const state = recordState(r);
  const statusText = str(r?.status);
  const splitPending = statusText.includes('تجميع القطية') || statusText === 'split_pending' || str(r?.paymentStatus) === 'split_pending';
  const needsSupplier = kind === 'order' && state === 'paid' && !r?.isConvertedToInvoice && str(r?.paymentStatus) !== 'paid'
    && items.some((it) => {
      const name = str(lk.products.get(str(it?.productId))?.name || it?.name || it?.productName);
      return !!name && (lk.nameCount.get(robustNormalize(name)) || 0) > 1 && !it?.supplierSelected;
    });
  const deliveryType = str(r?.deliveryType);
  const countedPaid = (isPaidStatus(r?.paymentStatus)
    || (r?.paymentStatus === undefined && !isCancelledStatus(r?.status) && !isFailedStatus(r?.status)))
    && !splitPending;
  const out: NativeRecord = {
    id: str(r?.id || r?.invoiceId || r?.invoiceNo),
    kind,
    date: isoDate(r?.date || r?.createdAt),
    customerName: str(r?.customerName || r?.customerInfo?.name || r?.customer?.name),
    customerPhone: str(r?.customerPhone || r?.customerInfo?.phone || r?.customer?.phone),
    total: num(r?.totalAmount ?? r?.total),
    deliveryFee: num(r?.deliveryFee),
    discount: num(r?.discount),
    paymentMethod: str(r?.paymentMethod),
    state,
    statusText,
    deliveryType,
    deliveryDate: str(r?.deliveryDate || r?.deliveryDateKey),
    deliveryTime: str(r?.deliveryTime),
    address: addressText(r),
    notes: str(r?.notes),
    paymentLink: str(r?.paymentLink || r?.paymentUrl || r?.paymentURL),
    converted: Boolean(r?.isConvertedToInvoice),
    linkedInvoiceId: str(r?.linkedInvoiceId),
    lines,
    addonsTotal: lines.reduce((sum, l) => sum + l.a.reduce((s2, a) => s2 + a.p, 0), 0),
    paymentLabel: r?.paymentMethod ? arLabel(str(r.paymentMethod)) : '',
    deliveryLabel: DELIVERY_LABELS[deliveryType] || '',
    zone: zoneOf(r, lk),
    splitPending,
    needsSupplier,
    countedPaid,
    split: splitOf(r),
  };
  // Profit is the admin's alone: a partner's snapshot never carries the field at all.
  if (lk.admin && kind === 'invoice') out.profit = num(computeInvoiceProfit(r, lk.productList));
  return out;
}

/** Pure: what the native screens read. Newest first, deleted invoices hidden, never a cost; profit for the admin only. */
export function buildNativeSnapshot(data: any, role: NativeRole | null, account: { uid: string; email: string } | null) {
  const lk = buildLookup(data, role);
  const byNewest = (a: NativeRecord, b: NativeRecord) => (b.date || '').localeCompare(a.date || '');
  const invoices = getUnifiedInvoices(data)
    .filter((i: any) => i && !isHiddenAsDeleted(i))
    .map((i: any) => project(i, i?.isORDOrder ? 'order' : 'invoice', lk))
    .filter((r) => r.id)
    .sort(byNewest)
    .slice(0, 2500);
  const orders = (Array.isArray(data?.orders) ? data.orders : [])
    .map((o: any) => project(o, 'order', lk))
    .filter((r: NativeRecord) => r.id)
    .sort(byNewest)
    .slice(0, 1000);
  return { v: 2, role, account, at: Date.now(), invoices, orders };
}

type Source = () => { data: any; role: NativeRole | null; user: { uid: string; email: string } | null };

/** Called by App.tsx with a getter for the latest state; nothing is built until the app asks. */
export function publishNativeData(source: Source | null) {
  if (typeof window === 'undefined') return;
  const w = window as any;
  if (!source) {
    delete w.__nativeData;
    // Absent data also means «still loading». `__nativeSignedOut` is true only once the sign-in check has finished
    // and while it finds nobody.
    auth?.authStateReady?.().then(() => {
      if (!w.__nativeData) Object.defineProperty(w, '__nativeSignedOut', { configurable: true, get: () => !auth.currentUser });
    }).catch(() => {});
    return;
  }
  delete w.__nativeSignedOut;
  w.__nativeData = {
    version: 1,
    snapshot: () => {
      const s = source();
      return buildNativeSnapshot(s.data, s.role, s.user);
    },
    /** Who is signed in (cheap), so the app can tell a different person apart without reading the lists. */
    who: () => {
      const s = source();
      return { role: s.role, account: s.user };
    },
    idToken: async (): Promise<string> => {
      try { return (await auth.currentUser?.getIdToken()) || ''; } catch { return ''; }
    },
  };
}

/** Tell the shell the page's data moved (it re-reads, throttled). */
export function notifyNativeData() {
  try { window.dispatchEvent(new Event('native-data')); } catch {}
}

/**
 * «في الويب» from the native orders screen: the shell leaves `{ id, at }` here and OrderPage opens that
 * order when it mounts. Pure so it can be tested: returns the order to open (or null).
 * Read once: the key is cleared when the order is found, or when the link is stale (over two minutes) or broken.
 * A fresh link whose order is not loaded yet stays, so OrderPage can try again when the orders arrive.
 */
export const NATIVE_ORDER_LINK_KEY = 'nativeOrderDeepLink';
export function takeNativeOrderDeepLink<T extends { id: string }>(
  storage: Pick<Storage, 'getItem' | 'removeItem'> | null | undefined,
  orders: T[],
  now = Date.now(),
): T | null {
  if (!storage) return null;
  let raw: string | null = null;
  try { raw = storage.getItem(NATIVE_ORDER_LINK_KEY); } catch { return null; }
  if (!raw) return null;
  const clear = () => { try { storage.removeItem(NATIVE_ORDER_LINK_KEY); } catch {} };
  try {
    const link = JSON.parse(raw);
    const id = str(link?.id);
    if (!id || !(now - num(link?.at) < 120_000)) { clear(); return null; }
    const order = (orders || []).find((o) => o && String(o.id) === id) || null;
    if (order) clear();
    return order;
  } catch {
    clear();
    return null;
  }
}
