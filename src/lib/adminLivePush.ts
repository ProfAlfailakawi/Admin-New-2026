/**
 * The iPhone app's Live Activity «ما ينتظر» (site orders waiting for payment, WhatsApp conversations that need a person),
 * started and kept true by the server while the app sleeps. Pure helpers; src/lib/adminLiveService.ts does the I/O.
 *
 * - The counts are COUNTED from the stored orders and conversations on every run (never moved by +1/-1), with the same
 *   rule the app and the page use (src/lib/recordState.ts).
 * - A device with a running card gets an update when the card's content changes, a quiet repeat before the card goes
 *   stale, and an end once nothing waits.
 * - A device without a card gets a push-to-start only when something NEWLY waits.
 * - Nothing but counts, the age of the oldest wait and (admin only) today's number of site orders reaches the Lock
 *   Screen: no name, number, phone or amount.
 */
import { createHash } from 'node:crypto';
import { recordState } from './recordState';

export type LiveRole = 'admin' | 'partner';

/** Encoded exactly as the app's `AdminLiveState`; `since` is seconds since 2001 (Swift's default `Date`). */
export interface LiveContentState {
  pending: number;
  support?: number;
  phase: 'queue' | 'clear';
  since?: number;
  /** 0 fresh, 1 waiting 10 minutes, 2 waiting 30 minutes: the colour of the card. */
  level?: 0 | 1 | 2;
  /** Admin only: how many site orders were placed today. A count, never a sum. */
  today?: number;
}

export const ACTIVITY_TOKEN_MAX_AGE_MS = 12 * 3600 * 1000;
export const START_TOKEN_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
export const LIVE_STALE_SECONDS = 45 * 60;
export const LIVE_CLEAR_STAYS_SECONDS = 5 * 60;
/** An unchanged card is sent again this long after the last push (the wake-up is booked at 30 minutes). */
export const HEARTBEAT_AFTER_MS = 25 * 60 * 1000;
export const HEARTBEAT_EVERY_MS = 30 * 60 * 1000;
export const AMBER_AFTER_MS = 10 * 60 * 1000;
export const RED_AFTER_MS = 30 * 60 * 1000;
/** A started card that never reported its own token is not started again for this long. */
export const START_RETRY_AFTER_MS = 30 * 60 * 1000;
export const MAX_REMEMBERED_KEYS = 600;
const SWIFT_EPOCH_SECONDS = 978_307_200;

/**
 * The admin, exactly as firestore.rules `isAdmin()` defines it (keep both in step). Anyone else on the push allow-list is a
 * partner. The role is never taken from what the app sends.
 */
export const ADMIN_UIDS = new Set(['2KVrKwyvmVaKQYc9iiw87xoztrA3', 'abi4lzKo4VfiLkrBAkYfK8NjtLS2']);
export const ADMIN_EMAILS = new Set(['volcanokw@gmail.com', 'Volcanokw@gmail.com']);
export function liveRoleFor(identity: { uid?: string; email?: string | null }): LiveRole {
  return ADMIN_UIDS.has(String(identity.uid || '')) || ADMIN_EMAILS.has(String(identity.email || '')) ? 'admin' : 'partner';
}

export const isLiveToken = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{32,400}$/i.test(value);

// ── Counting from the source ────────────────────────────────────────────────

function timeMs(raw: any): number {
  if (!raw) return 0;
  if (typeof raw?.toDate === 'function') return raw.toDate().getTime();
  if (typeof raw?.seconds === 'number') return raw.seconds * 1000;
  if (typeof raw === 'number') return raw;
  const parsed = new Date(raw).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * The orders as the page holds them (src/App.tsx): the stored mirror, plus the newest documents of the `orders`
 * collection, which add new orders and update the payment status of known ones.
 */
export function mergeSiteOrders(mirror: any[], newest: any[], cutoffMs = 0): any[] {
  const out = (Array.isArray(mirror) ? mirror : []).filter(Boolean).slice();
  const index = new Map(out.map((o, i) => [String(o?.id || ''), i]));
  for (const order of newest || []) {
    if (cutoffMs && timeMs(order?.updatedAt || order?.createdAt || order?.date || order?.orderDate || order?.timestamp) < cutoffMs) continue;
    const id = String(order?.id || '');
    const at = index.get(id);
    if (at === undefined) { index.set(id, out.length); out.push(order); continue; }
    const known = out[at];
    if (known.status !== order.status || known.paymentStatus !== order.paymentStatus || known.paymentId !== order.paymentId) out[at] = { ...known, ...order };
  }
  return out;
}

export interface Waiting { key: string; sinceMs: number; }
export interface QueueReading { orders: Waiting[]; conversations: Waiting[]; ordersToday: number; }

const opaque = (kind: string, id: string) => `${kind}:${createHash('sha256').update(id).digest('hex').slice(0, 16)}`;
const kuwaitDay = (ms: number) => new Date(ms + 3 * 3600 * 1000).toISOString().slice(0, 10);

/** `AdminLogic.pendingOrders` (state "pending" and not converted), and today's site orders. */
export function readSiteOrders(orders: any[], nowMs: number): { waiting: Waiting[]; today: number } {
  const waiting: Waiting[] = [];
  let today = 0;
  const day = kuwaitDay(nowMs);
  for (const o of orders || []) {
    const id = String(o?.id || o?.invoiceId || o?.invoiceNo || '');
    // The page's lists do not hide soft-deleted orders, so neither does the count.
    if (!id) continue;
    const state = recordState(o);
    const placed = timeMs(o?.date || o?.createdAt);
    if (placed && state !== 'cancelled' && kuwaitDay(placed) === day) today += 1;
    if (state !== 'pending' || o?.isConvertedToInvoice) continue;
    waiting.push({ key: opaque('o', id), sinceMs: placed && placed <= nowMs ? placed : 0 });
  }
  return { waiting, today };
}

export function readConversations(conversations: Array<{ id: string; [key: string]: any }>, nowMs: number): Waiting[] {
  return (conversations || [])
    // A claimed one is still in the inbox's queue, but no longer waits on the card.
    .filter((c) => c && c.status === 'needs_support' && !c.claimedBy)
    .map((c) => {
      const since = timeMs(c.supportRequestedAt || c.lastInboundAt || c.botPausedAt);
      return { key: opaque('c', String(c.id)), sinceMs: since && since <= nowMs ? since : 0 };
    });
}

export function ageLevel(sinceMs: number, nowMs: number): 0 | 1 | 2 {
  const age = sinceMs ? nowMs - sinceMs : 0;
  return age >= RED_AFTER_MS ? 2 : age >= AMBER_AFTER_MS ? 1 : 0;
}

const mine = (reading: QueueReading, role: LiveRole) => (role === 'admin' ? [...reading.orders, ...reading.conversations] : reading.orders);

/** The card a role sees. A partner never sees the WhatsApp count or the day's orders. Nil when nothing waits. */
export function contentFor(reading: QueueReading, role: LiveRole, nowMs: number): LiveContentState | null {
  const waiting = mine(reading, role);
  if (!waiting.length) return null;
  const times = waiting.map((w) => w.sinceMs).filter(Boolean);
  const since = times.length ? Math.min(...times) : 0;
  return {
    pending: reading.orders.length,
    ...(role === 'admin' ? { support: reading.conversations.length } : {}),
    phase: 'queue',
    ...(since ? { since: Math.floor(since / 1000) - SWIFT_EPOCH_SECONDS } : {}),
    level: ageLevel(since, nowMs),
    ...(role === 'admin' ? { today: reading.ordersToday } : {}),
  };
}

export function clearFor(role: LiveRole): LiveContentState {
  return role === 'admin' ? { pending: 0, support: 0, phase: 'clear' } : { pending: 0, phase: 'clear' };
}

// ── What to push ─────────────────────────────────────────────────────────────

/**
 * What may start or ring a card: a conversation at once, an unpaid order once the alerts consider it unpaid (`graceMs`),
 * so an ordinary checkout that pays in a minute starts nothing.
 */
export function eligibleKeys(reading: QueueReading, nowMs: number, graceMs: number): { orders: string[]; conversations: string[] } {
  return {
    orders: reading.orders.filter((w) => !w.sinceMs || nowMs - w.sinceMs >= graceMs).map((w) => w.key),
    conversations: reading.conversations.map((w) => w.key),
  };
}

/** The keys not seen by the previous run; on the very first run only what has just begun waiting. */
export function newKeys(reading: QueueReading, previous: string[] | null, nowMs: number, graceMs: number, floorMs = 0): Set<string> {
  const now = eligibleKeys(reading, nowMs, graceMs);
  const all = [...now.orders, ...now.conversations];
  if (previous) {
    const seen = new Set(previous);
    // `floorMs`: the memory was full, so anything that has waited longer than its last entry is not news.
    const since = new Map([...reading.orders, ...reading.conversations].map((w) => [w.key, w.sinceMs]));
    return new Set(all.filter((key) => !seen.has(key) && (!floorMs || since.get(key)! > floorMs)));
  }
  const recent = new Set([...reading.orders, ...reading.conversations]
    .filter((w) => w.sinceMs && nowMs - w.sinceMs < graceMs + 10 * 60 * 1000).map((w) => w.key));
  return new Set(all.filter((key) => recent.has(key)));
}

/** What a run remembers: the newest waiting items, and where the memory was cut if there were more. */
export function rememberedKeys(reading: QueueReading, nowMs: number, graceMs: number): { keys: string[]; floorMs: number } {
  const eligible = eligibleKeys(reading, nowMs, graceMs);
  const wanted = new Set([...eligible.conversations, ...eligible.orders]);
  const items = [...reading.conversations, ...reading.orders].filter((w) => wanted.has(w.key)).sort((a, b) => b.sinceMs - a.sinceMs);
  const kept = items.slice(0, MAX_REMEMBERED_KEYS);
  return { keys: kept.map((w) => w.key), floorMs: items.length > kept.length ? Math.max(1, kept[kept.length - 1].sinceMs) : 0 };
}

export interface LiveTokenRecord {
  token: string;
  kind: 'start' | 'activity';
  role: LiveRole;
  email: string;
  deviceId?: string;
  updatedAtMs: number;
  lastHash?: string;
  lastPushAtMs?: number;
  lastStartAtMs?: number;
}

export interface LiveSend {
  token: string;
  kind: 'start' | 'activity';
  payload: { aps: Record<string, unknown> };
  priority: 5 | 10;
  hash: string;
  endsToken: boolean;
}

export const contentHash = (state: LiveContentState) => createHash('sha256').update(JSON.stringify(state)).digest('hex').slice(0, 24);

const relevance = (state: LiveContentState) => ((state.support || 0) > 0 || state.level === 2 ? 100 : 50);

export function updatePayload(event: 'update' | 'end', state: LiveContentState, nowSeconds: number) {
  const aps: Record<string, unknown> = { timestamp: nowSeconds, event, 'content-state': state, 'relevance-score': relevance(state) };
  if (event === 'update') aps['stale-date'] = nowSeconds + LIVE_STALE_SECONDS;
  else aps['dismissal-date'] = nowSeconds + LIVE_CLEAR_STAYS_SECONDS;
  return { aps };
}

/** Generic words for the push-to-start alert (the Lock Screen may be seen by others). */
export function startAlert(conversation: boolean): { title: string; body: string } {
  return conversation
    ? { title: 'إدارة التراث', body: 'محادثة واتساب تحتاج رداً' }
    : { title: 'إدارة التراث', body: 'طلب جديد ينتظر الدفع' };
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
      'relevance-score': relevance(state),
      alert,
    },
  };
}

/** One person's one phone. A record from an older app carries no device, so its account stands for it. */
export const deviceKeyOf = (r: LiveTokenRecord) => r.deviceId || `${r.email}|${r.role}`;

export function planLiveSends(records: LiveTokenRecord[], reading: QueueReading, fresh: Set<string>, nowMs: number): LiveSend[] {
  const nowSeconds = Math.floor(nowMs / 1000);
  const live = records.filter((r) => nowMs - r.updatedAtMs < (r.kind === 'start' ? START_TOKEN_MAX_AGE_MS : ACTIVITY_TOKEN_MAX_AGE_MS));
  const running = new Set(live.filter((r) => r.kind === 'activity').map(deviceKeyOf));
  const started = new Set<string>();
  const conversationKeys = new Set(reading.conversations.map((w) => w.key));
  const out: LiveSend[] = [];
  for (const r of live) {
    const state = contentFor(reading, r.role, nowMs);
    const newWork = mine(reading, r.role).filter((w) => fresh.has(w.key));
    if (r.kind === 'activity') {
      if (!state) {
        const clear = clearFor(r.role);
        out.push({ token: r.token, kind: 'activity', payload: updatePayload('end', clear, nowSeconds), priority: 10, hash: contentHash(clear), endsToken: true });
        continue;
      }
      const hash = contentHash(state);
      const changed = hash !== r.lastHash;
      if (!changed && nowMs - (r.lastPushAtMs || 0) < HEARTBEAT_AFTER_MS) continue;
      out.push({ token: r.token, kind: 'activity', payload: updatePayload('update', state, nowSeconds), priority: newWork.length ? 10 : 5, hash, endsToken: false });
    } else if (state && newWork.length) {
      const device = deviceKeyOf(r);
      if (running.has(device) || started.has(device) || nowMs - (r.lastStartAtMs || 0) < START_RETRY_AFTER_MS) continue;
      started.add(device);
      const alert = startAlert(newWork.some((w) => conversationKeys.has(w.key)));
      out.push({ token: r.token, kind: 'start', payload: startPayload(r.role, state, alert, nowSeconds), priority: 10, hash: contentHash(state), endsToken: false });
    }
  }
  return out;
}

/**
 * The next moment the card needs the server without any event: its colour changes, it must be sent again before it goes
 * stale, or an unpaid order becomes work worth starting a card for. 0 when nothing is due.
 */
export function nextWakeAtMs(records: LiveTokenRecord[], reading: QueueReading, nowMs: number, graceMs: number): number {
  const times: number[] = [];
  const cards = records.filter((r) => r.kind === 'activity' && nowMs - r.updatedAtMs < ACTIVITY_TOKEN_MAX_AGE_MS);
  for (const card of cards) {
    const waiting = mine(reading, card.role).map((w) => w.sinceMs).filter(Boolean);
    // Never in the past: a push that failed is tried again in five minutes.
    times.push(Math.max((card.lastPushAtMs || nowMs) + HEARTBEAT_EVERY_MS, nowMs + 5 * 60 * 1000));
    if (waiting.length) {
      const since = Math.min(...waiting);
      times.push(since + AMBER_AFTER_MS, since + RED_AFTER_MS);
    }
  }
  if (records.some((r) => r.kind === 'start')) {
    for (const w of reading.orders) if (w.sinceMs) times.push(w.sinceMs + graceMs + 5_000);
  }
  const future = times.filter((t) => t > nowMs);
  return future.length ? Math.min(...future) : 0;
}
