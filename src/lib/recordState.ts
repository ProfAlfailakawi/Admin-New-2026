/**
 * The state of one invoice or order, as the iPhone app's lists read it (src/native/nativeData.ts). The Live Activity's
 * server counts with the same function, so the Lock Screen and the page cannot disagree about what is waiting.
 */
import { isPaidStatus, isFailedStatus, isCancelledStatus } from './status-utils';

export type RecordState = 'paid' | 'pending' | 'failed' | 'cancelled';

export function recordState(r: any): RecordState {
  const texts = [r?.paymentStatus, r?.payment_status, r?.status];
  if (r?.paid === true || texts.some((t) => isPaidStatus(t))) return 'paid';
  if (texts.some((t) => isCancelledStatus(t))) return 'cancelled';
  if (r?.failed === true || texts.some((t) => isFailedStatus(t))) return 'failed';
  return 'pending';
}
