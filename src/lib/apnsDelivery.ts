// APNs delivery helpers for the native admin app (server.ts: fanOutApnsAdminAlert).
//
// Cloud Run runs this server with request-based CPU: once a request has been answered,
// the instance gets no CPU until the next request arrives. The APNs send used to run in
// the background after the alert's request had moved on, so it froze halfway and only
// completed when the next request woke the server, which in practice was when the owner
// opened the app. Sends are now awaited inside the request that raised the alert, with a
// bound so a slow APNs answer can never push a payment webhook toward its deadline.

export type ApnsFanOutOutcome = { delivered: number; failed: number; timedOut?: boolean };

/** Failures worth one more try: nothing in them says the device or the key is wrong. */
export function isTransientApnsFailure(reason: string | undefined): boolean {
  const text = String(reason || "");
  return /^APNS_(TIMEOUT|CONN|REQ)\b/.test(text) || /^APNS_(429|5\d\d)\b/.test(text);
}

/** The task's value, or the fallback's once `ms` have passed without one. */
export async function settleWithin<T>(task: Promise<T>, ms: number, fallback: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback()), ms);
  });
  try {
    return await Promise.race([task, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * The FCM result with the APNs outcome folded in. Any device that accepted the alert
 * counts as a delivery, so an owner who uses only the iPhone app is no longer reported
 * as "nobody got it" (which released the claim and resent the alert on later passes).
 */
export function mergeApnsIntoPushResult<T extends Record<string, any>>(result: T, apns: ApnsFanOutOutcome) {
  const fcmSuccessCount = Number(result?.successCount || 0);
  const successCount = fcmSuccessCount + apns.delivered;
  const merged: Record<string, any> = {
    ...result,
    success: successCount > 0,
    successCount,
    fcmSuccessCount,
    apnsDelivered: apns.delivered,
    apnsFailed: apns.failed,
  };
  if (apns.timedOut) merged.apnsTimedOut = true;
  if (successCount > 0 && merged.error !== undefined) {
    merged.fcmError = merged.error;
    delete merged.error;
  }
  return merged;
}
