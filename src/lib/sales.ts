import { isCancelledStatus, isFailedStatus, isPaidStatus } from './status-utils';
import { coerceDateValue, getKuwaitDateInputValue } from './utils';

/**
 * «المبيعات» shows our invoices and the website's orders in one list. The two stay two kinds of record
 * (numbers, storage and permissions unchanged); these helpers only say how each one reads on the page.
 */
export type SaleSource = 'ours' | 'site';
export type SaleFilter = 'all' | SaleSource;

/** The website order behind a record: its own number, or the order it was converted from. */
export const saleOrderId = (sale: any): string => {
  const id = String(sale?.id || '');
  if (id.startsWith('ORD-')) return id;
  const linked = String(sale?.linkedOrderId || '');
  return linked.startsWith('ORD-') ? linked : '';
};

export const saleSource = (sale: any): SaleSource =>
  saleOrderId(sale) || sale?.isORDOrder || sale?.isConvertedFromWebsite ? 'site' : 'ours';

/** Website numbers are long; people know them by the last four characters. */
export const saleNumber = (sale: any): string => {
  const id = String(sale?.id || '');
  return id.startsWith('ORD') ? `ORD-${id.slice(-4)}` : id;
};

export type SaleStatusTone = 'paid' | 'waiting' | 'failed' | 'cancelled';

/** One set of payment words for both kinds. The order of the checks is the invoice log's own. */
export const saleStatus = (sale: any): { tone: SaleStatusTone; label: string } => {
  const either = (test: (s: any) => boolean) => test(sale?.paymentStatus) || test(sale?.status);
  if (either(isPaidStatus)) return { tone: 'paid', label: 'مدفوع' };
  if (either(isCancelledStatus)) {
    return { tone: 'cancelled', label: String(sale?.status || '').includes('انتهى وقت القطية') ? 'انتهى وقت القطية' : 'ملغي' };
  }
  if (either(isFailedStatus)) return { tone: 'failed', label: 'فشل الدفع' };
  if (`${sale?.status || ''} ${sale?.paymentStatus || ''}`.includes('تجميع القطية')) return { tone: 'waiting', label: 'قطية جارية' };
  return { tone: 'waiting', label: 'بانتظار الدفع' };
};

/** What the totals count: paid, and older records that never stored a payment status. */
export const isCountedSale = (sale: any): boolean =>
  (isPaidStatus(sale?.paymentStatus) ||
    (sale?.paymentStatus === undefined && !isCancelledStatus(sale?.status) && !isFailedStatus(sale?.status))) &&
  !String(sale?.status).includes('تجميع القطية') &&
  sale?.paymentStatus !== 'split_pending' &&
  sale?.status !== 'split_pending';

const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MONTH_NAMES = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

/** The heading of a day in the list, from its Kuwait day key («2026-12-31»). */
export const saleDayLabel = (key: string, now = new Date()): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return 'بدون تاريخ';
  if (key === getKuwaitDateInputValue(now)) return 'اليوم';
  if (key === getKuwaitDateInputValue(new Date(now.getTime() - 86_400_000))) return 'أمس';
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const sameYear = getKuwaitDateInputValue(now).startsWith(m[1]);
  return `${DAY_NAMES[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]} ${day} ${MONTH_NAMES[month - 1]}${sameYear ? '' : ` ${year}`}`;
};

export const saleDayKey = (date: any): string => {
  const d = coerceDateValue(date);
  return d ? getKuwaitDateInputValue(d) : '';
};
