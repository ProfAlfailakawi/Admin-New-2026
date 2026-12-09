import { describe, it, expect, vi, afterEach } from 'vitest';
import { isTransientApnsFailure, mergeApnsIntoPushResult, settleWithin } from '../lib/apnsDelivery';

// iPhone-app alerts showed up only when the app was opened: the APNs send ran after the
// request that raised it had been answered, and Cloud Run froze it there. It is now
// awaited, bounded, and counted with the FCM result.

afterEach(() => {
  vi.useRealTimers();
});

describe('which APNs failures get one more try', () => {
  it('retries dropped connections, timeouts and a busy APNs', () => {
    expect(isTransientApnsFailure('APNS_TIMEOUT')).toBe(true);
    expect(isTransientApnsFailure('APNS_CONN socket hang up')).toBe(true);
    expect(isTransientApnsFailure('APNS_REQ stream reset')).toBe(true);
    expect(isTransientApnsFailure('APNS_429 TooManyRequests')).toBe(true);
    expect(isTransientApnsFailure('APNS_503 ServiceUnavailable')).toBe(true);
  });
  it('does not retry an answer that blames the token, the key or the payload', () => {
    expect(isTransientApnsFailure('APNS_410 Unregistered')).toBe(false);
    expect(isTransientApnsFailure('APNS_400 BadDeviceToken')).toBe(false);
    expect(isTransientApnsFailure('APNS_403 ExpiredProviderToken')).toBe(false);
    expect(isTransientApnsFailure('APNS_NOT_CONFIGURED')).toBe(false);
    expect(isTransientApnsFailure(undefined)).toBe(false);
  });
});

describe('waiting for APNs inside the request, with a bound', () => {
  it('returns the delivery result when it arrives in time', async () => {
    const out = await settleWithin(Promise.resolve({ delivered: 1, failed: 0 }), 1_000, () => ({ delivered: 0, failed: 0, timedOut: true }));
    expect(out).toEqual({ delivered: 1, failed: 0 });
  });
  it('stops waiting at the bound instead of holding the request', async () => {
    vi.useFakeTimers();
    const never = new Promise<{ delivered: number; failed: number; timedOut?: boolean }>(() => {});
    const pending = settleWithin(never, 10_000, () => ({ delivered: 0, failed: 0, timedOut: true }));
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toEqual({ delivered: 0, failed: 0, timedOut: true });
  });
});

describe('counting iPhone deliveries with the web ones', () => {
  it('adds APNs deliveries to the FCM successes', () => {
    const out = mergeApnsIntoPushResult({ success: true, tokensCount: 2, successCount: 2, failureCount: 0 }, { delivered: 1, failed: 0 });
    expect(out).toMatchObject({ success: true, successCount: 3, fcmSuccessCount: 2, apnsDelivered: 1, apnsFailed: 0 });
  });
  it('reports a delivery when only the iPhone app accepted the alert', () => {
    const out = mergeApnsIntoPushResult({ success: false, tokensCount: 0, error: 'No active push tokens' }, { delivered: 1, failed: 0 });
    expect(out.success).toBe(true);
    expect(out.successCount).toBe(1);
    expect(out.error).toBeUndefined();
    expect(out.fcmError).toBe('No active push tokens');
  });
  it('still reports a failure when no device accepted it', () => {
    const out = mergeApnsIntoPushResult({ success: false, tokensCount: 0, error: 'No active push tokens' }, { delivered: 0, failed: 1, timedOut: true });
    expect(out).toMatchObject({ success: false, successCount: 0, error: 'No active push tokens', apnsTimedOut: true });
  });
});
