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
 * - Moments (charter section 6.5): the card is ONE moment. For the admin the written order is 1 the WhatsApp link needs
 *   scanning again («bridge»: the bot is silent for every customer), 2 the queues. The other moment is a number in the chip.
 *   A phone that did not enrol as «moments» (an older build) gets exactly the queue card it always got.
 * - The person's own switches (cards off, one sound muted, quiet hours) and the events they hid live on the phone's device
 *   document and are honoured here: an off kind is never started or updated; the one sound is dropped when muted or quiet.
 */
import { createHash } from 'node:crypto';
import { recordState } from './recordState';

export type LiveRole = 'admin' | 'partner';
/** The static labels of the moments (hide memory, settings, counters and this server's whitelist). */
export type LiveMoment = 'queue' | 'bridge';
export const LIVE_MOMENTS: readonly LiveMoment[] = ['bridge', 'queue'];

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
  /** Absent means the queues. «bridge»: WhatsApp needs to be linked again (admin, a moments phone only). */
  moment?: 'bridge';
  /** How many other moments wait behind this one («و1 غيرها»). Absent when none. */
  others?: number;
  /** An opaque id of the event (never a name or a number): «إخفاء» remembers it. */
  event?: string;
}

/** What a phone told the server (device document): its build's abilities, switches and the events it hid. */
export interface LivePrefs {
  /** The phone's build knows the moments and «إخفاء»; false: send it the Phase 1 queue card only. */
  moments: boolean;
  off: LiveMoment[];
  muted: LiveMoment[];
  /** Quiet hours in the phone's own zone: minutes since midnight and the zone's offset from UTC in minutes. */
  quiet?: { startMin: number; endMin: number; tzMin: number };
  /** `bridge:<event>` keys of hidden events. */
  hidden: string[];
}
export const NO_PREFS: LivePrefs = { moments: false, off: [], muted: [], hidden: [] };

/** Mirrors the app's `LiveQuietHours.isQuiet`: off unless set, may wrap midnight, an empty window silences nothing. */
export function isQuietAt(quiet: LivePrefs['quiet'], nowMs: number): boolean {
  if (!quiet) return false;
  const norm = (m: number) => ((m % 1440) + 1440) % 1440;
  const [from, to] = [norm(quiet.startMin), norm(quiet.endMin)];
  if (from === to) return false;
  const local = norm(Math.floor(nowMs / 60_000) + quiet.tzMin);
  return from < to ? local >= from && local < to : local >= from || local < to;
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
/** `bridge`: WhatsApp needs a scan since `sinceMs` (an opaque `event` id derived from it). null/absent: it is fine or unknown. */
export interface BridgeFault extends Waiting { event: string; }
export interface QueueReading { orders: Waiting[]; conversations: Waiting[]; ordersToday: number; bridge?: BridgeFault | null; }

export const bridgeEventId = (sinceMs: number) => createHash('sha256').update(`bridge|${sinceMs}`).digest('hex').slice(0, 12);
export const bridgeFault = (sinceMs: number): BridgeFault => ({ key: `b:${bridgeEventId(sinceMs)}`, sinceMs, event: bridgeEventId(sinceMs) });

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

/** The moments this phone may show, in the written order (bridge first). Counts of the queue only when its kind is on. */
export function momentsFor(reading: QueueReading, role: LiveRole, prefs: LivePrefs = NO_PREFS) {
  const queue = prefs.moments && prefs.off.includes('queue') ? [] : mine(reading, role);
  const bridge = prefs.moments && role === 'admin' && reading.bridge && !prefs.off.includes('bridge') && !prefs.hidden.includes(`bridge:${reading.bridge.event}`)
    ? reading.bridge : null;
  return { queue, bridge };
}

/** The card a role sees. A partner never sees the WhatsApp count or the day's orders. Nil when nothing waits. */
export function contentFor(reading: QueueReading, role: LiveRole, nowMs: number, prefs: LivePrefs = NO_PREFS): LiveContentState | null {
  const { queue: waiting, bridge } = momentsFor(reading, role, prefs);
  if (!waiting.length && !bridge) return null;
  const toSwift = (ms: number) => Math.floor(ms / 1000) - SWIFT_EPOCH_SECONDS;
  const base = { pending: reading.orders.length, ...(role === 'admin' ? { support: reading.conversations.length } : {}), phase: 'queue' as const };
  if (bridge) {
    return {
      ...base,
      ...(bridge.sinceMs ? { since: toSwift(bridge.sinceMs) } : {}),
      level: ageLevel(bridge.sinceMs, nowMs),
      ...(role === 'admin' ? { today: reading.ordersToday } : {}),
      moment: 'bridge',
      ...(waiting.length ? { others: 1 } : {}),
      event: bridge.event,
    };
  }
  const times = waiting.map((w) => w.sinceMs).filter(Boolean);
  const since = times.length ? Math.min(...times) : 0;
  return {
    ...base,
    ...(since ? { since: toSwift(since) } : {}),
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
export function eligibleKeys(reading: QueueReading, nowMs: number, graceMs: number): { orders: string[]; conversations: string[]; bridge: string[] } {
  return {
    orders: reading.orders.filter((w) => !w.sinceMs || nowMs - w.sinceMs >= graceMs).map((w) => w.key),
    conversations: reading.conversations.map((w) => w.key),
    // The link is news the moment it is seen: the bot is already silent.
    bridge: reading.bridge ? [reading.bridge.key] : [],
  };
}

/** The keys not seen by the previous run; on the very first run only what has just begun waiting. */
export function newKeys(reading: QueueReading, previous: string[] | null, nowMs: number, graceMs: number, floorMs = 0): Set<string> {
  const now = eligibleKeys(reading, nowMs, graceMs);
  const all = [...now.orders, ...now.conversations, ...now.bridge];
  const everything = [...reading.orders, ...reading.conversations, ...(reading.bridge ? [reading.bridge] : [])];
  if (previous) {
    const seen = new Set(previous);
    // `floorMs`: the memory was full, so anything that has waited longer than its last entry is not news.
    const since = new Map(everything.map((w) => [w.key, w.sinceMs]));
    return new Set(all.filter((key) => !seen.has(key) && (!floorMs || since.get(key)! > floorMs)));
  }
  const recent = new Set(everything
    .filter((w) => w.sinceMs && nowMs - w.sinceMs < graceMs + 10 * 60 * 1000).map((w) => w.key));
  return new Set(all.filter((key) => recent.has(key)));
}

/** What a run remembers: the newest waiting items, and where the memory was cut if there were more. */
export function rememberedKeys(reading: QueueReading, nowMs: number, graceMs: number): { keys: string[]; floorMs: number } {
  const eligible = eligibleKeys(reading, nowMs, graceMs);
  const wanted = new Set([...eligible.conversations, ...eligible.orders, ...eligible.bridge]);
  const items = [...reading.conversations, ...reading.orders, ...(reading.bridge ? [reading.bridge] : [])].filter((w) => wanted.has(w.key)).sort((a, b) => b.sinceMs - a.sinceMs);
  const kept = items.slice(0, MAX_REMEMBERED_KEYS);
  return { keys: kept.map((w) => w.key), floorMs: items.length > kept.length ? Math.max(1, kept[kept.length - 1].sinceMs) : 0 };
}

export interface LiveTokenRecord {
  token: string;
  /** APNs ActivityKit token or Android FCM registration token. */
  platform?: 'ios' | 'android';
  kind: 'start' | 'activity';
  role: LiveRole;
  email: string;
  deviceId?: string;
  updatedAtMs: number;
  lastHash?: string;
  lastPushAtMs?: number;
  lastStartAtMs?: number;
  /** The phone's switches and abilities (its device document). Absent: an older build, which gets the Phase 1 card. */
  prefs?: LivePrefs;
}

export interface LiveSend {
  token: string;
  platform?: 'ios' | 'android';
  kind: 'start' | 'activity';
  role: LiveRole;
  payload: { aps: Record<string, unknown> };
  priority: 5 | 10;
  hash: string;
  endsToken: boolean;
}

export const contentHash = (state: LiveContentState) => createHash('sha256').update(JSON.stringify(state)).digest('hex').slice(0, 24);

const relevance = (state: LiveContentState) => (state.moment === 'bridge' || (state.support || 0) > 0 || state.level === 2 ? 100 : 50);

export function updatePayload(event: 'update' | 'end', state: LiveContentState, nowSeconds: number) {
  const aps: Record<string, unknown> = { timestamp: nowSeconds, event, 'content-state': state, 'relevance-score': relevance(state) };
  if (event === 'update') aps['stale-date'] = nowSeconds + LIVE_STALE_SECONDS;
  else aps['dismissal-date'] = nowSeconds + LIVE_CLEAR_STAYS_SECONDS;
  return { aps };
}

/** Generic words for the push-to-start alert (the Lock Screen may be seen by others). */
export function startAlert(kind: 'conversation' | 'order' | 'bridge' | boolean): { title: string; body: string } {
  const what = kind === true ? 'conversation' : kind === false ? 'order' : kind;
  if (what === 'bridge') return { title: 'إدارة التراث', body: 'واتساب يحتاج إعادة ربط' };
  return what === 'conversation'
    ? { title: 'إدارة التراث', body: 'محادثة واتساب تحتاج رداً' }
    : { title: 'إدارة التراث', body: 'طلب جديد ينتظر الدفع' };
}

/**
 * Whether the one sound may be made for this kind now: the person muted that kind, or it is inside their quiet hours (the
 * phone cannot filter a push's sound afterwards, so the server drops the alert and starts the card silently).
 */
export function mayAlert(prefs: LivePrefs | undefined, kind: LiveMoment, nowMs: number): boolean {
  if (!prefs?.moments) return true;
  return !prefs.muted.includes(kind) && !isQuietAt(prefs.quiet, nowMs);
}

/** Push-to-start: the attributes are the app's `AdminLiveAttributes(identity: AdminLiveIdentity(role:))`. */
export function startPayload(role: LiveRole, state: LiveContentState, alert: { title: string; body: string } | null, nowSeconds: number) {
  return {
    aps: {
      timestamp: nowSeconds,
      event: 'start',
      'content-state': state,
      'attributes-type': 'AdminLiveAttributes',
      attributes: { identity: { role } },
      'stale-date': nowSeconds + LIVE_STALE_SECONDS,
      'relevance-score': relevance(state),
      // No alert, no sound: the card still appears (muted kind, quiet hours).
      ...(alert ? { alert } : {}),
    },
  };
}

/** One person's one phone. A record from an older app carries no device, so its account stands for it. */
export const deviceKeyOf = (r: LiveTokenRecord) => r.deviceId || `${r.email}|${r.role}`;

export function planLiveSends(records: LiveTokenRecord[], reading: QueueReading, fresh: Set<string>, nowMs: number): LiveSend[] {
  const nowSeconds = Math.floor(nowMs / 1000);
  const live = records.filter((r) => nowMs - r.updatedAtMs < (r.platform === 'android' || r.kind === 'start' ? START_TOKEN_MAX_AGE_MS : ACTIVITY_TOKEN_MAX_AGE_MS));
  const running = new Set(live.filter((r) => r.kind === 'activity').map(deviceKeyOf));
  const started = new Set<string>();
  const conversationKeys = new Set(reading.conversations.map((w) => w.key));
  const out: LiveSend[] = [];
  for (const r of live) {
    const state = contentFor(reading, r.role, nowMs, r.prefs);
    // What may start or ring this phone: its own moments only (an older build's phone sees the queues, as before).
    const { queue, bridge } = momentsFor(reading, r.role, r.prefs);
    const newWork = [...queue, ...(bridge ? [bridge] : [])].filter((w) => fresh.has(w.key));
    if (r.kind === 'activity') {
      if (!state) {
        const clear = clearFor(r.role);
      out.push({ token: r.token, platform: r.platform || 'ios', kind: 'activity', role: r.role, payload: updatePayload('end', clear, nowSeconds), priority: 10, hash: contentHash(clear), endsToken: true });
        continue;
      }
      const hash = contentHash(state);
      const changed = hash !== r.lastHash;
      if (!changed && nowMs - (r.lastPushAtMs || 0) < HEARTBEAT_AFTER_MS) continue;
      out.push({ token: r.token, platform: r.platform || 'ios', kind: 'activity', role: r.role, payload: updatePayload('update', state, nowSeconds), priority: newWork.length ? 10 : 5, hash, endsToken: false });
    } else if (state && newWork.length) {
      const device = deviceKeyOf(r);
      if (running.has(device) || started.has(device) || nowMs - (r.lastStartAtMs || 0) < START_RETRY_AFTER_MS) continue;
      started.add(device);
      // The card's own moment decides the words and whether the one sound is allowed.
      const kind: LiveMoment = state.moment === 'bridge' ? 'bridge' : 'queue';
      const ring = mayAlert(r.prefs, kind, nowMs);
      // Muted or quiet: the same words, never a sound, priority 5. The `alert` stays because it is unverified on a device that a push-to-start
      // without one is accepted; at worst this is a silent banner, never no card.
      const alert = startAlert(kind === 'bridge' ? 'bridge' : newWork.some((w) => conversationKeys.has(w.key)) ? 'conversation' : 'order');
      out.push({ token: r.token, platform: r.platform || 'ios', kind: 'start', role: r.role, payload: startPayload(r.role, state, alert, nowSeconds), priority: ring ? 10 : 5, hash: contentHash(state), endsToken: false });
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
    const shown = momentsFor(reading, card.role, card.prefs);
    const waiting = [...shown.queue, ...(shown.bridge ? [shown.bridge] : [])].map((w) => w.sinceMs).filter(Boolean);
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
