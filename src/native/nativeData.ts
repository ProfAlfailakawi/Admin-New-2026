/**
 * قراءة للشاشات الأصلية في تطبيق Apple (apple/ios/App/App/Screens).
 *
 * الشاشات الأصلية لا تتصل بـ Firebase ولا تحمل الجلسة: تسأل الصفحة نفسها عمّا تعرضه الآن
 * (الفواتير والطلبات بعد دمج الأرشيف والسجل اللحظي) وتطلب منها رمز الدخول عند نداء الخادم.
 * هذا الملف قراءة فقط: لا يكتب شيئاً ولا يغيّر حالة، ولا يحمل تكلفة أو ربحاً (الشريك لا يراهما).
 * في المتصفح وأندرويد لا يقرؤه أحد، فلا أثر له.
 */
import { auth } from '../firebase';
import { getUnifiedInvoices } from '../lib/utils';
import { isHiddenAsDeleted } from '../lib/invoiceDeletion';
import { isPaidStatus, isFailedStatus, isCancelledStatus } from '../lib/status-utils';

export type NativeRole = 'admin' | 'partner';

export type NativeLine = { n: string; q: number; p: number };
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

function stateOf(r: any): NativeRecord['state'] {
  const texts = [r?.paymentStatus, r?.payment_status, r?.status];
  if (r?.paid === true || texts.some((t) => isPaidStatus(t))) return 'paid';
  if (texts.some((t) => isCancelledStatus(t))) return 'cancelled';
  if (r?.failed === true || texts.some((t) => isFailedStatus(t))) return 'failed';
  return 'pending';
}

function project(r: any, kind: NativeRecord['kind']): NativeRecord {
  const items: any[] = Array.isArray(r?.items) ? r.items : [];
  return {
    id: str(r?.id || r?.invoiceId || r?.invoiceNo),
    kind,
    date: isoDate(r?.date || r?.createdAt),
    customerName: str(r?.customerName || r?.customerInfo?.name || r?.customer?.name),
    customerPhone: str(r?.customerPhone || r?.customerInfo?.phone || r?.customer?.phone),
    total: num(r?.totalAmount ?? r?.total),
    deliveryFee: num(r?.deliveryFee),
    discount: num(r?.discount),
    paymentMethod: str(r?.paymentMethod),
    state: stateOf(r),
    statusText: str(r?.status),
    deliveryType: str(r?.deliveryType),
    deliveryDate: str(r?.deliveryDate || r?.deliveryDateKey),
    deliveryTime: str(r?.deliveryTime),
    address: addressText(r),
    notes: str(r?.notes),
    paymentLink: str(r?.paymentLink || r?.paymentUrl || r?.paymentURL),
    converted: Boolean(r?.isConvertedToInvoice),
    linkedInvoiceId: str(r?.linkedInvoiceId),
    lines: items.map((it) => ({
      n: str(it?.name || it?.productName || it?.productId),
      q: num(it?.quantity ?? it?.qty ?? 1),
      p: num(it?.priceAtTime ?? it?.price),
    })),
  };
}

/** Pure: what the native screens read. Newest first, deleted invoices hidden, no cost or profit. */
export function buildNativeSnapshot(data: any, role: NativeRole | null, account: { uid: string; email: string } | null) {
  const byNewest = (a: NativeRecord, b: NativeRecord) => (b.date || '').localeCompare(a.date || '');
  const invoices = getUnifiedInvoices(data)
    .filter((i: any) => i && !isHiddenAsDeleted(i))
    .map((i: any) => project(i, i?.isORDOrder ? 'order' : 'invoice'))
    .filter((r) => r.id)
    .sort(byNewest)
    .slice(0, 2500);
  const orders = (Array.isArray(data?.orders) ? data.orders : [])
    .map((o: any) => project(o, 'order'))
    .filter((r: NativeRecord) => r.id)
    .sort(byNewest)
    .slice(0, 1000);
  return { v: 1, role, account, at: Date.now(), invoices, orders };
}

type Source = () => { data: any; role: NativeRole | null; user: { uid: string; email: string } | null };

/** Called by App.tsx with a getter for the latest state; nothing is built until the app asks. */
export function publishNativeData(source: Source | null) {
  if (typeof window === 'undefined') return;
  const w = window as any;
  if (!source) { delete w.__nativeData; return; }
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
