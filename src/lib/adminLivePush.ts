/**
 * The iPhone app's Live Activity «ما ينتظر» (site orders waiting for payment, WhatsApp conversations that need a person),
 * started and kept true by the server while the app sleeps. Pure helpers; server.ts does the I/O.
 *
 * - The app reports its push-to-start token (iOS 17.2+) and each card's own push token, with the counts it last read (the
 *   baseline: the app is the source of truth whenever it is open).
 * - Between openings the alerts the server already sends move the counts: a new order waiting for payment (+1 pending), an
 *   order paid (-1 pending), a conversation asking for a person (+1 support). Each alert event moves them once.
 * - A device with a running card gets an update (or an end once nothing waits); a device without one gets a push-to-start,
 *   but only for an alert that ADDS work. Counts only: no name, number, phone or amount ever reaches the Lock Screen.
 */

export type LiveTokenKind = 'start' | 'activity';
export type LiveRole = 'admin' | 'partner';
export interface QueueCounts { pending: number; support: number }

/** Encoded exactly as the app's `AdminLiveState` (support is absent for a partner, who has no inbox). */
export interface LiveContentState { pending: number; support?: number; phase: 'queue' | 'clear' }

export const LIVE_TOKEN_MAX_AGE_MS = 12 * 3600 * 1000;
export const LIVE_STALE_SECONDS = 45 * 60;
export const LIVE_CLEAR_STAYS_SECONDS = 5 * 60;
export const MAX_APPLIED_EVENTS = 100;

/**
 * The admin, exactly as firestore.rules `isAdmin()` defines it (keep both in step). Anyone else on the push allow-list is a
 * partner. The role is never taken from what the app sends.
 */
export const ADMIN_UIDS = new Set(['2KVrKwyvmVaKQYc9iiw87xoztrA3', 'abi4lzKo4VfiLkrBAkYfK8NjtLS2']);
export const ADMIN_EMAILS = new Set(['volcanokw@gmail.com', 'Volcanokw@gmail.com']);
export function liveRoleFor(identity: { uid?: string; email?: string | null }): LiveRole {
  return ADMIN_UIDS.has(String(identity.uid || '')) || ADMIN_EMAILS.has(String(identity.email || '')) ? 'admin' : 'partner';
}

/**
 * One key per piece of work, whichever path raised the alert: the same order waiting for payment is announced under
 * `safe-worker-payment-pending-immediate-<id>` by one path and `…-<id>@<era>` by another, so the count keys on the alert type
 * and the order or invoice in its link, falling back to the event id without its era suffix.
 */
export function liveEventKey(alertType: string, eventId: string, url?: string): string {
  const match = /[?&](?:order|invoice)=([^&#]+)/.exec(String(url || ''));
  if (match) {
    let id = match[1];
    try { id = decodeURIComponent(id); } catch { /* keep as is */ }
    return `${alertType}:${id}`;
  }
  return `${alertType}:${String(eventId).replace(/@\d{12}$/, '')}`;
}

export const isLiveToken = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{32,400}$/i.test(value);
export const isLiveRole = (value: unknown): value is LiveRole => value === 'admin' || value === 'partner';
export const isLiveKind = (value: unknown): value is LiveTokenKind => value === 'start' || value === 'activity';

const count = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n < 100_000 ? n : null;
};

/** The counts a report carries, or null when it carries none (a token-only report keeps the baseline). */
export function reportedCounts(body: { pending?: unknown; support?: unknown } | undefined, previous: QueueCounts): QueueCounts | null {
  const pending = count(body?.pending);
  if (pending === null) return null;
  const support = count(body?.support);
  return { pending, support: support ?? previous.support };
}

/** How one alert moves the queue. Anything else leaves it as it is. */
export function alertDelta(alertType: string): Partial<QueueCounts> | null {
  switch (alertType) {
    case 'payment_pending_immediate': return { pending: 1 };
    case 'payment_paid': return { pending: -1 };
    case 'whatsapp_support': return { support: 1 };
    default: return null;
  }
}

export function applyDelta(counts: QueueCounts, delta: Partial<QueueCounts>): QueueCounts {
  return {
    pending: Math.max(0, counts.pending + (delta.pending || 0)),
    support: Math.max(0, counts.support + (delta.support || 0)),
  };
}

/** Whether this alert brings new work (only those may start a card on a device that has none). */
export const addsWork = (delta: Partial<QueueCounts>) => (delta.pending || 0) > 0 || (delta.support || 0) > 0;

/** The card a role sees. A partner never sees the WhatsApp count. Nil when nothing waits. */
export function contentFor(counts: QueueCounts, role: LiveRole): LiveContentState | null {
  const total = counts.pending + (role === 'admin' ? counts.support : 0);
  if (total <= 0) return null;
  return role === 'admin' ? { pending: counts.pending, support: counts.support, phase: 'queue' } : { pending: counts.pending, phase: 'queue' };
}

export function clearFor(role: LiveRole): LiveContentState {
  return role === 'admin' ? { pending: 0, support: 0, phase: 'clear' } : { pending: 0, phase: 'clear' };
}

/** Whether a role's card changes with this alert at all (a WhatsApp alert means nothing to a partner). */
export const concerns = (delta: Partial<QueueCounts>, role: LiveRole) => Boolean(delta.pending) || (role === 'admin' && Boolean(delta.support));

/** Generic words for the push-to-start alert (the Lock Screen may be seen by others). */
export function startAlert(delta: Partial<QueueCounts>): { title: string; body: string } {
  return (delta.support || 0) > 0
    ? { title: 'إدارة التراث', body: 'محادثة واتساب تحتاج رداً' }
    : { title: 'إدارة التراث', body: 'طلب جديد ينتظر الدفع' };
}

export function updatePayload(event: 'update' | 'end', state: LiveContentState, nowSeconds: number) {
  const aps: Record<string, unknown> = { timestamp: nowSeconds, event, 'content-state': state };
  if (event === 'update') aps['stale-date'] = nowSeconds + LIVE_STALE_SECONDS;
  else aps['dismissal-date'] = nowSeconds + LIVE_CLEAR_STAYS_SECONDS;
  return { aps };
}

/** Push-to-start: the attributes are the app's `AdminLiveAttributes(identity: AdminLiveIdentity(role:))`. */
export function startPayload(role: LiveRole, state: LiveContentState, alert: { title: string; body: string }, nowSeconds: number) {
  return {
    aps: {
      timestamp: nowSeconds,
      event: 'start',
      'content-state': state,
      'attributes-type': 'AdminLiveAttributes',
      attributes: { identity: { role } },
      'stale-date': nowSeconds + LIVE_STALE_SECONDS,
      alert,
    },
  };
}

export interface LiveTokenRecord { token: string; kind: LiveTokenKind; role: LiveRole; email: string; active: boolean; updatedAtMs: number }

export type LiveSend =
  | { token: string; kind: 'activity'; payload: ReturnType<typeof updatePayload>; endsToken: boolean }
  | { token: string; kind: 'start'; payload: ReturnType<typeof startPayload> };

/** Which pushes one alert makes. */
export function planLiveSends(records: LiveTokenRecord[], counts: QueueCounts, delta: Partial<QueueCounts>, nowMs: number): LiveSend[] {
  const nowSeconds = Math.floor(nowMs / 1000);
  const fresh = records.filter(r => r.active && nowMs - r.updatedAtMs < LIVE_TOKEN_MAX_AGE_MS);
  const running = new Set(fresh.filter(r => r.kind === 'activity').map(r => `${r.email}|${r.role}`));
  const out: LiveSend[] = [];
  for (const r of fresh) {
    if (!concerns(delta, r.role)) continue;
    const state = contentFor(counts, r.role);
    if (r.kind === 'activity') {
      out.push(state
        ? { token: r.token, kind: 'activity', payload: updatePayload('update', state, nowSeconds), endsToken: false }
        : { token: r.token, kind: 'activity', payload: updatePayload('end', clearFor(r.role), nowSeconds), endsToken: true });
    } else if (state && addsWork(delta) && !running.has(`${r.email}|${r.role}`)) {
      out.push({ token: r.token, kind: 'start', payload: startPayload(r.role, state, startAlert(delta), nowSeconds) });
    }
  }
  return out;
}
