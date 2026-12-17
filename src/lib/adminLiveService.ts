/**
 * The I/O of the admin Live Activity: who is enrolled, which tokens are live, counting the queues from the stored data,
 * pushing, and the one action on the card («استلمت المحادثة»). Everything outside is injected, so tests use fakes.
 *
 * Documents in `apnsAdminLiveTokens` (closed to clients by firestore.rules):
 *   device_<hash>  a phone a signed-in manager enrolled: its key's hash, its account and role
 *   <hash>         a push-to-start token or one card's own token
 * `adminLive/queue` remembers which waiting items were already seen, as hashes.
 */
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  bridgeFault, contentFor, contentHash, isLiveToken, liveRoleFor, LIVE_MOMENTS, mergeSiteOrders, newKeys, nextWakeAtMs, NO_PREFS, planLiveSends,
  readConversations, readSiteOrders, clearFor, rememberedKeys, type LiveMoment, type LivePrefs, type LiveRole, type LiveTokenRecord, type QueueReading,
} from './adminLivePush';
import { isAdminLiveFcmToken } from './adminLiveFcm';

export const ENROLLMENT_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const COLLECTION = 'apnsAdminLiveTokens';
/** One run sends at a time across all instances: the lease lasts longer than a run (APNs answers within 15 s) and then lapses by itself. */
export const RUN_LEASE_MS = 60_000;
/** An empty read of the stored orders is believed only when a second one, this long after the first, says the same. */
export const EMPTY_ORDERS_CONFIRM_MS = 4 * 60_000;

export type ApnsResult = { sent: boolean; dead?: boolean; reason?: string };

export interface AdminLiveDeps {
  db: () => any;
  /** The stored mirror's orders, the newest `orders` documents and the mirror's authoritative-write time. */
  loadOrders: () => Promise<{ mirror: any[]; newest: any[]; cutoffMs: number }>;
  /** The conversations waiting for a person, when the caller shares that read; the query below otherwise. */
  loadNeedsSupport?(): Promise<{ docs: any[] }>;
  send: (token: string, payload: unknown, priority: 5 | 10, platform?: 'ios' | 'android', role?: LiveRole) => Promise<ApnsResult>;
  /** Whether pushes can be sent at all (APNs configured). */
  canSend: () => boolean;
  allowedEmail: (email: string) => boolean;
  bookWake: (atMs: number) => Promise<void>;
  /** Whether WhatsApp needs to be linked again (the bridge asks for a scan: only a person can fix it). Failing reads say false. */
  bridgeNeedsLink?: () => Promise<boolean>;
  /** The fields that move a conversation to the person who took it (server.ts keeps their shape). */
  claimPatch: (email: string) => Record<string, unknown>;
  graceMs: number;
  now?: () => number;
  /** Waits between tries for the run lease (tests pass an instant one). */
  sleep?: (ms: number) => Promise<void>;
}

export type DeviceCredentials = { deviceId: string; deviceKey: string };

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const tokenDoc = (token: string) => sha(token).slice(0, 40);
const deviceDoc = (deviceId: string) => `device_${sha(deviceId).slice(0, 40)}`;

export function readCredentials(body: any): DeviceCredentials | null {
  const deviceId = String(body?.deviceId || '');
  const deviceKey = String(body?.deviceKey || '');
  return /^[A-Za-z0-9-]{16,64}$/.test(deviceId) && /^[0-9a-f]{64}$/.test(deviceKey) ? { deviceId, deviceKey } : null;
}

/**
 * What the card routes count a caller by: the phone's id when it sent a well-formed one, else its sign-in or card token
 * (hashed), else one shared bucket. Never the address: behind Hosting every caller shares it.
 */
/**
 * The admission of a card-route call. A key is counted per window (`perKey`). A key not seen to succeed before is also
 * counted among the new keys of the window (`newKeys`), so inventing ids cannot grow without bound; but a phone that has
 * succeeded before never meets that cap, so a flood of invented ids can lock out nobody who is already enrolled.
 */
export function createLiveAdmission(options: { now?: () => number; perKey?: number; newKeys?: number; windowMs?: number; maxKnown?: number } = {}) {
  const now = options.now ?? Date.now;
  const perKey = options.perKey ?? 60, newKeysCap = options.newKeys ?? 300, windowMs = options.windowMs ?? 5 * 60_000, maxKnown = options.maxKnown ?? 2000;
  let windowStart = now();
  let counts = new Map<string, number>();
  let newInWindow = 0;
  const known = new Map<string, number>();
  return {
    admit(key: string): boolean {
      const t = now();
      if (t - windowStart >= windowMs) { windowStart = t; counts = new Map(); newInWindow = 0; }
      const isKnown = known.has(key);
      if (!isKnown && !counts.has(key)) {
        if (newInWindow >= newKeysCap) return false;
        newInWindow += 1;
      }
      const used = (counts.get(key) ?? 0) + 1;
      if (used > perKey) return false;
      counts.set(key, used);
      return true;
    },
    /** The call succeeded: this key is a real phone. */
    confirm(key: string) {
      known.delete(key);
      known.set(key, now());
      if (known.size > maxKnown) known.delete(known.keys().next().value as string);
    },
  };
}

/**
 * The middleware of the card routes. A key becomes «known» only when a handler proved the credential and said so with
 * `markLiveVerified(res)`: routes that answer 200 to anyone (unenroll, unregister, start-token/remove) never do.
 */
export function liveAdmissionMiddleware(admission: ReturnType<typeof createLiveAdmission>) {
  return (req: any, res: any, next: () => void) => {
    const key = liveRateKey(req);
    if (!admission.admit(key)) return res.status(429).json({ error: 'slow down' });
    res.on('finish', () => { if (res.statusCode < 400 && res.locals?.liveVerified === true) admission.confirm(key); });
    return next();
  };
}
export function markLiveVerified(res: any) {
  res.locals = res.locals || {};
  res.locals.liveVerified = true;
}

export function liveRateKey(req: { body?: any; headers?: Record<string, unknown> }): string {
  const credentials = readCredentials(req.body);
  // The id and the key together: an id invented by a caller is a new bucket only for the one global cap below.
  if (credentials) return `d:${sha(`${credentials.deviceId}|${credentials.deviceKey}`).slice(0, 24)}`;
  const other = String(req.headers?.authorization || req.body?.token || '');
  return other ? `t:${sha(other).slice(0, 24)}` : 'anonymous';
}

/** What the device document says about its build and switches. Anything unreadable is the safe default (no moments, nothing off). */
export function readPrefs(data: any): LivePrefs {
  const kinds = (value: unknown): LiveMoment[] => (Array.isArray(value) ? value.filter((k): k is LiveMoment => LIVE_MOMENTS.includes(k as LiveMoment)) : []);
  const q = data?.quiet;
  const int = (v: unknown, lo: number, hi: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : null);
  const quiet = q && int(q.startMin, 0, 1439) !== null && int(q.endMin, 0, 1439) !== null && int(q.tzMin, -840, 840) !== null
    ? { startMin: q.startMin, endMin: q.endMin, tzMin: q.tzMin } : undefined;
  const hidden = Array.isArray(data?.hidden) ? data.hidden.map((h: any) => String(h?.k || '')).filter((k: string) => /^bridge:[a-f0-9]{8,24}$/.test(k)) : [];
  return { moments: data?.moments === true, off: kinds(data?.off), muted: kinds(data?.muted), ...(quiet ? { quiet } : {}), hidden };
}

export const BRIDGE_CLEAR_HOLD_MS = 3 * 60_000;
export const HIDDEN_KEEP_MS = 7 * 24 * 3600 * 1000;
const HIDDEN_MAX = 20;

/**
 * The body of `/api/admin-live/prefs`, all text and checked key by key: kinds against the static list, minutes and the zone as
 * integers in range, one hidden event as «bridge:<hex id>». Returns the patch to merge, or null when nothing in it is valid.
 */
export function parsePrefsBody(body: any, nowMs: number, hiddenNow: Array<{ k: string; at: number }> = []) {
  const patch: Record<string, unknown> = {};
  const csv = (value: unknown): LiveMoment[] | null => {
    if (typeof value !== 'string' || value.length > 64) return null;
    const parts = value.split(',').filter(Boolean);
    return parts.every((k) => LIVE_MOMENTS.includes(k as LiveMoment)) ? [...new Set(parts)] as LiveMoment[] : null;
  };
  const off = csv(body?.off); if (off) patch.off = off;
  const muted = csv(body?.muted); if (muted) patch.muted = muted;
  if (body?.quiet === 'off') patch.quiet = null;
  else if (typeof body?.quiet === 'string') {
    const m = /^(\d{1,4})-(\d{1,4})$/.exec(body.quiet);
    const tz = Number(body?.tz);
    if (m && Number(m[1]) < 1440 && Number(m[2]) < 1440 && Number.isInteger(tz) && tz >= -840 && tz <= 840) patch.quiet = { startMin: Number(m[1]), endMin: Number(m[2]), tzMin: tz };
  }
  if (typeof body?.hide === 'string' && /^bridge:[a-f0-9]{8,24}$/.test(body.hide)) {
    const kept = hiddenNow.filter((h) => h && h.k !== body.hide && nowMs - Number(h.at) < HIDDEN_KEEP_MS);
    kept.push({ k: body.hide, at: nowMs });
    patch.hidden = kept.sort((a, b) => Number(b.at) - Number(a.at)).slice(0, HIDDEN_MAX);
  }
  return Object.keys(patch).length ? patch : null;
}

const sameHash = (a: string, b: string) => a.length === 64 && b.length === 64 && timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

export function createAdminLive(deps: AdminLiveDeps) {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const col = () => deps.db().collection(COLLECTION);
  let orders: { at: number; mirrorEmpty: boolean; value: { waiting: ReturnType<typeof readSiteOrders>['waiting']; today: number } } | null = null;

  async function activeDocs(): Promise<Array<{ ref: any; data: any; id: string }>> {
    const snap = await col().where('active', '==', true).get();
    return snap.docs.map((d: any) => ({ ref: d.ref, data: d.data() || {}, id: String(d.id || d.ref?.id || '') }));
  }

  /** The device, when the key matches an enrolment that is still allowed. */
  async function device(body: any, { anyAge = false } = {}) {
    const credentials = readCredentials(body);
    if (!credentials) return null;
    const ref = col().doc(deviceDoc(credentials.deviceId));
    const data = (await ref.get()).data();
    if (!data || data.kind !== 'device' || !sameHash(String(data.keyHash || ''), sha(credentials.deviceKey))) return null;
    if (!anyAge && (data.active !== true || now() - Number(data.updatedAtMs || 0) > ENROLLMENT_MAX_AGE_MS)) return null;
    if (!deps.allowedEmail(String(data.email || ''))) return null;
    return { deviceId: credentials.deviceId, email: String(data.email), role: data.role as LiveRole, ref, prefs: readPrefs(data) };
  }

  /** `identity` comes from a verified Firebase ID token, never from the body. */
  async function enroll(identity: { uid: string; email: string }, body: any): Promise<boolean> {
    const credentials = readCredentials(body);
    if (!credentials) return false;
    // Merged: the weekly enrolment must not wipe the person's switches or the events they hid. `moments` is only ever turned on
    // by a build that says it knows them (an older build's enrolment leaves a phone as it was).
    await col().doc(deviceDoc(credentials.deviceId)).set({
      kind: 'device', active: true, keyHash: sha(credentials.deviceKey), uid: identity.uid, email: identity.email, role: liveRoleFor(identity), updatedAtMs: now(),
      ...(body?.moments === '1' ? { moments: true } : {}),
    }, { merge: true });
    return true;
  }

  /** Android token enrollment requires both the current allow-listed Firebase identity and this phone's device key. */
  async function registerFcmToken(identity: { uid: string; email: string }, body: any): Promise<boolean> {
    const token = body?.token;
    const found = await device(body);
    if (!found || !isAdminLiveFcmToken(token) || found.email !== identity.email) return false;
    const deviceData = (await found.ref.get()).data() || {};
    if (deviceData.uid && String(deviceData.uid) !== identity.uid) return false;
    const ref = col().doc(tokenDoc(token));
    const existing = (await ref.get()).data() || {};
    if (existing.platform === 'ios' && existing.token === token) return false;
    await ref.set({
      token, kind: 'start', platform: 'android', role: found.role, email: found.email,
      deviceId: found.deviceId, active: true, updatedAtMs: now(), lastStartAtMs: 0,
      lastHash: '', lastPushAtMs: 0, ended: false, dead: false,
    }, { merge: true });
    for (const doc of await activeDocs()) {
      if (doc.id !== ref.id && doc.data.platform === 'android' && doc.data.deviceId === found.deviceId) {
        await doc.ref.set({ active: false }, { merge: true });
      }
    }
    return true;
  }

  /** A notification swipe is local to this enrolled phone; the next genuinely new queue moment may start again. */
  async function dismissFcmCard(body: any): Promise<boolean> {
    const found = await device(body);
    if (!found) return false;
    const target = (await activeDocs()).find((doc) => doc.data.platform === 'android' && doc.data.deviceId === found.deviceId);
    if (!target || !isAdminLiveFcmToken(target.data.token)) return false;
    const at = now();
    await target.ref.set({ kind: 'start', lastStartAtMs: at, lastPushAtMs: at, lastHash: '' }, { merge: true });
    const kind = body?.liveKind;
    const key = String(body?.liveKey || '');
    if (kind === 'bridge' && /^[a-f0-9]{8,24}$/.test(key)) {
      const stored = (await found.ref.get()).data() || {};
      const patch = parsePrefsBody({ hide: `bridge:${key}` }, at, Array.isArray(stored.hidden) ? stored.hidden : []);
      if (patch) await found.ref.set(patch, { merge: true });
    }
    return true;
  }

  /**
   * The person's switches and one hidden event, from the phone's own key (never a page). Every field is validated; what is not
   * valid is ignored. 403 when the key matches no live enrolment, 400 when nothing in the body was usable.
   */
  async function setPrefs(body: any): Promise<200 | 400 | 403> {
    const found = await device(body);
    if (!found) return 403;
    const data = (await found.ref.get()).data() || {};
    const patch = parsePrefsBody(body, now(), Array.isArray(data.hidden) ? data.hidden : []);
    if (!patch) return 400;
    // `hidden` is a small array (pruned and capped by the parser), so a merge replaces it whole.
    await found.ref.set(patch, { merge: true });
    return 200;
  }

  /** Signed out: the phone and everything it registered. */
  async function unenroll(body: any): Promise<boolean> {
    const found = await device(body, { anyAge: true });
    if (!found) return false;
    await found.ref.set({ active: false, updatedAtMs: now() }, { merge: true });
    for (const doc of await activeDocs()) if (doc.data.deviceId === found.deviceId) await doc.ref.set({ active: false }, { merge: true });
    return true;
  }

  /**
   * Stores one token. A token that is dead (APNs refused it) or whose card ended is never made active again, whatever
   * an app sends.
   */
  async function putToken(token: string, kind: 'start' | 'activity', owner: { email: string; role: LiveRole; deviceId?: string }, extra: Record<string, unknown> = {}) {
    const ref = col().doc(tokenDoc(token));
    const existing = (await ref.get()).data();
    if (existing?.dead === true || existing?.ended === true) return false;
    await ref.set({
      token, kind, role: owner.role, email: owner.email, active: true, updatedAtMs: now(), ...(owner.deviceId ? { deviceId: owner.deviceId } : {}), ...extra,
    }, { merge: true });
    if (owner.deviceId) {
      // One card and one push-to-start token per phone: the older ones are superseded.
      for (const doc of await activeDocs()) {
        if (doc.data.kind === kind && doc.data.deviceId === owner.deviceId && doc.data.token !== token) await doc.ref.set({ active: false }, { merge: true });
      }
    }
    return true;
  }

  /** The card's own token, from native code (also in a background launch). 410 when that card is over. */
  async function registerCard(body: any): Promise<200 | 400 | 403 | 410> {
    const found = await device(body);
    if (!found) return 403;
    if (!isLiveToken(body?.token)) return 400;
    const stored = await putToken(body.token, 'activity', found, { activityId: String(body?.activityId || '').slice(0, 128) });
    if (!stored) return 410;
    // The card exists: a later swipe must not leave the push-to-start cooling down.
    for (const doc of await activeDocs()) if (doc.data.kind === 'start' && doc.data.deviceId === found.deviceId) await doc.ref.set({ lastStartAtMs: 0 }, { merge: true });
    await deps.bookWake(now() + 60_000);
    return 200;
  }

  /** The holder of a card's token may stop its pushes; nothing is created for an unknown token. */
  async function unregisterCard(body: any): Promise<boolean> {
    if (!isLiveToken(body?.token)) return false;
    const ref = col().doc(tokenDoc(body.token));
    const data = (await ref.get()).data();
    if (data?.kind !== 'activity') return false;
    await ref.set({ active: false, ended: true }, { merge: true });
    return true;
  }

  async function registerStart(body: any): Promise<200 | 400 | 403 | 410> {
    const found = await device(body);
    if (!found) return 403;
    if (!isLiveToken(body?.token)) return 400;
    return (await putToken(body.token, 'start', found)) ? 200 : 410;
  }

  async function removeStart(body: any): Promise<boolean> {
    if (!isLiveToken(body?.token)) return false;
    const ref = col().doc(tokenDoc(body.token));
    if ((await ref.get()).data()?.kind !== 'start') return false;
    await ref.set({ active: false }, { merge: true });
    return true;
  }

  /** The route older app builds call (signed in, `{token, kind, end}`). Their counts are ignored: we count. */
  async function legacyReport(identity: { uid: string; email: string }, body: any): Promise<boolean> {
    const { token, kind, end } = body || {};
    if (!isLiveToken(token) || (kind !== 'start' && kind !== 'activity')) return false;
    if (end === true) {
      const ref = col().doc(tokenDoc(token));
      if ((await ref.get()).data()) await ref.set({ active: false, ...(kind === 'activity' ? { ended: true } : {}) }, { merge: true });
      return true;
    }
    await putToken(token, kind, { email: identity.email, role: liveRoleFor(identity) });
    return true;
  }

  async function reading(freshOrders: boolean): Promise<QueueReading> {
    const t = now();
    if (freshOrders || !orders || t - orders.at > 5 * 60 * 1000) {
      const source = await deps.loadOrders();
      orders = { at: t, mirrorEmpty: source.mirror.length === 0, value: readSiteOrders(mergeSiteOrders(source.mirror, source.newest, source.cutoffMs), t) };
    }
    const snap = await (deps.loadNeedsSupport
      ? deps.loadNeedsSupport()
      : deps.db().collection('whatsappConversations').where('status', '==', 'needs_support').limit(200).get());
    return {
      orders: orders.value.waiting,
      ordersToday: orders.value.today,
      conversations: readConversations(snap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })), t),
    };
  }

  let ordersDirty = true;
  /** The orders changed: the next run reads them again. */
  const touchOrders = () => { ordersDirty = true; };

  /** The atomic claim of a run: only the holder of the lease counts and sends, so two instances never send the same push. */
  async function acquireRun(owner: string): Promise<boolean> {
    const leaseRef = deps.db().collection('adminLive').doc('lease');
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const t = now();
      const got = await deps.db().runTransaction(async (tx: any) => {
        const held = (await tx.get(leaseRef)).data();
        if (held && Number(held.untilMs) > t && held.owner !== owner) return false;
        tx.set(leaseRef, { owner, untilMs: t + RUN_LEASE_MS }, { merge: true });
        return true;
      });
      if (got) return true;
      await sleep(1500);
    }
    return false;
  }

  async function releaseRun(owner: string): Promise<void> {
    const leaseRef = deps.db().collection('adminLive').doc('lease');
    try {
      await deps.db().runTransaction(async (tx: any) => {
        if ((await tx.get(leaseRef)).data()?.owner === owner) tx.set(leaseRef, { untilMs: 0 }, { merge: true });
      });
    } catch (error: any) {
      // The lease lapses by itself within a minute.
      console.warn('[APNS LIVE] could not release the run lease:', error?.message || error);
    }
  }

  /** One pass, as the only runner: see `runPass`. A run that finds another one working waits briefly, then books a retry. */
  async function dispatch(): Promise<void> {
    if (!deps.db() || !deps.canSend()) return;
    // One token per run: a run can only give back the lease it took itself.
    const run = randomUUID();
    if (!(await acquireRun(run))) { await deps.bookWake(now() + 60_000); return; }
    try { await runPass(); } finally { await releaseRun(run); }
  }

  /** Count, compare with what each card last showed, push, remember, book the next wake-up. */
  async function runPass(): Promise<void> {
    const docs = await activeDocs();
    const byToken = new Map<string, { ref: any; data: any }>();
    const records: LiveTokenRecord[] = [];
    // Each phone's own abilities and switches, by its device document.
    const prefsOf = new Map<string, LivePrefs>();
    for (const doc of docs) if (doc.data.kind === 'device') prefsOf.set(doc.id, readPrefs(doc.data));
    for (const doc of docs) {
      const x = doc.data;
      const platform = x.platform === 'android' ? 'android' : 'ios';
      const validToken = platform === 'android' ? isAdminLiveFcmToken(x.token) : isLiveToken(x.token);
      if ((x.kind !== 'start' && x.kind !== 'activity') || !validToken || (x.role !== 'admin' && x.role !== 'partner')) continue;
      if (!deps.allowedEmail(String(x.email || ''))) continue;
      byToken.set(x.token, doc);
      records.push({
        token: x.token, platform, kind: x.kind, role: x.role, email: String(x.email), deviceId: x.deviceId, updatedAtMs: Number(x.updatedAtMs) || 0,
        lastHash: x.lastHash, lastPushAtMs: Number(x.lastPushAtMs) || 0, lastStartAtMs: Number(x.lastStartAtMs) || 0,
        // A token with no device (an older build's report) has no moments: it keeps the queue card it always had.
        prefs: (typeof x.deviceId === 'string' && prefsOf.get(deviceDoc(x.deviceId))) || NO_PREFS,
      });
    }
    // Nobody to tell: read nothing.
    if (!records.length) {
      // Nobody can show a fault now: forget it in the stored memory so a later one is a new event.
      const stored = deps.db().collection('adminLive').doc('queue');
      if (Number(((await stored.get()).data() || {}).bridgeSinceMs)) await stored.set({ bridgeSinceMs: 0, bridgeClearAtMs: 0 }, { merge: true });
      return;
    }
    const dirty = ordersDirty;
    ordersDirty = false;
    let queue: QueueReading;
    try { queue = await reading(dirty); } catch (error) { ordersDirty = ordersDirty || dirty; throw error; }
    const t = now();
    const queueRef = deps.db().collection('adminLive').doc('queue');
    const memory = (await queueRef.get()).data() || {};
    const previous: string[] | null = Array.isArray(memory.keys) ? memory.keys : null;

    // The WhatsApp link: only an admin's moments phone ever sees it, so nothing is read unless one is enrolled. A failed read
    // is «unknown» (no moment, and the memory is left as it was), never «fine».
    let bridgeSince = Number(memory.bridgeSinceMs) || 0;
    if (deps.bridgeNeedsLink && records.some((r) => r.role === 'admin' && r.prefs?.moments)) {
      let needs: boolean | null = null;
      try { needs = await deps.bridgeNeedsLink(); } catch (error: any) { console.warn('[APNS LIVE] bridge read failed:', error?.message || error); }
      if (needs === true) {
        if (!bridgeSince) { bridgeSince = t; await queueRef.set({ bridgeSinceMs: t, bridgeClearAtMs: 0 }, { merge: true }); }
        else if (memory.bridgeClearAtMs) await queueRef.set({ bridgeClearAtMs: 0 }, { merge: true });
      } else if (needs === false && bridgeSince) {
        // A flip back needs to hold for a few minutes (two bridge devices may report differently): flapping must not mint new
        // event ids or alerts.
        const clearAt = Number(memory.bridgeClearAtMs) || 0;
        if (!clearAt) { await queueRef.set({ bridgeClearAtMs: t }, { merge: true }); await deps.bookWake(t + BRIDGE_CLEAR_HOLD_MS + 5_000); }
        else if (t - clearAt >= BRIDGE_CLEAR_HOLD_MS) { bridgeSince = 0; await queueRef.set({ bridgeSinceMs: 0, bridgeClearAtMs: 0 }, { merge: true }); }
        else await deps.bookWake(clearAt + BRIDGE_CLEAR_HOLD_MS + 5_000);
      }
      // needs === null (the read failed): what the last run knew stands.
    } else {
      // Nobody can show it now: forget the fault in the stored memory too, so a later fault is a new event with its own start.
      if (bridgeSince) await queueRef.set({ bridgeSinceMs: 0, bridgeClearAtMs: 0 }, { merge: true });
      bridgeSince = 0;
    }
    queue = { ...queue, bridge: bridgeSince ? bridgeFault(bridgeSince) : null };

    // The stored orders came back empty although the last run saw some waiting: a read that lost the list would end every
    // card with a false «nothing waits». Believe it only when a second read, minutes later, says the same. Meanwhile the
    // run goes on with the orders it last saw, so a new conversation is still announced.
    const emptiedAt = Number(memory.emptyOrdersAtMs) || 0;
    let held = false;
    if (queue.orders.length === 0 && orders?.mirrorEmpty && (previous || []).some((key) => key.startsWith('o:'))) {
      if (!emptiedAt || t - emptiedAt > 60 * 60_000) {
        await queueRef.set({ emptyOrdersAtMs: t }, { merge: true });
        held = true;
        await deps.bookWake(t + 5 * 60_000);
      } else if (t - emptiedAt < EMPTY_ORDERS_CONFIRM_MS) {
        held = true;
        await deps.bookWake(emptiedAt + 5 * 60_000);
      }
    }
    // A memory written before the last orders were kept (the first run after this version) has nothing to carry on with:
    // wait for the second read, as before.
    if (held && !Array.isArray(memory.lastOrders)) { ordersDirty = true; return; }
    if (held) {
      ordersDirty = true;
      const last = Array.isArray(memory.lastOrders) ? memory.lastOrders : [];
      queue = { ...queue, orders: last.map((x: any) => ({ key: String(x.key), sinceMs: Number(x.s) || 0 })), ordersToday: Number(memory.lastToday) || 0 };
    } else if (emptiedAt) await queueRef.set({ emptyOrdersAtMs: 0 }, { merge: true });

    const fresh = newKeys(queue, previous, t, deps.graceMs, Number(memory.floorMs) || 0);
    const perform = async (send: ReturnType<typeof planLiveSends>[number]): Promise<boolean> => {
      const doc = byToken.get(send.token);
      if (!doc) return false;
      const result = await deps.send(send.token, send.payload, send.priority, send.platform || 'ios', send.role);
      if (!result.sent) {
        if (result.dead) { await doc.ref.set({ active: false, dead: true }, { merge: true }); doc.data.active = false; }
        else console.warn('[APNS LIVE] send failed:', result.reason);
        return Boolean(result.dead);
      }
      if (send.kind === 'start') {
        await doc.ref.set(send.platform === 'android'
          ? { kind: 'activity', lastStartAtMs: t, lastHash: send.hash, lastPushAtMs: t, updatedAtMs: t }
          : { lastStartAtMs: t }, { merge: true });
        // Also in memory: the re-plan below must not start the same phone again.
        const started = records.find((r) => r.token === send.token);
        if (started) {
          started.lastStartAtMs = t;
          if (send.platform === 'android') { started.kind = 'activity'; started.lastHash = send.hash; started.lastPushAtMs = t; }
        }
        return false;
      }
      await doc.ref.set(send.endsToken ? { active: false, ended: true, lastPushAtMs: t } : { lastHash: send.hash, lastPushAtMs: t }, { merge: true });
      const record = records.find((r) => r.token === send.token)!;
      record.lastPushAtMs = t;
      if (send.endsToken) record.updatedAtMs = 0;
      return false;
    };
    const sends = planLiveSends(records, queue, fresh, t);
    const dead = new Set<string>();
    await Promise.all(sends.map(async (send) => { if (await perform(send) && send.kind === 'activity') dead.add(send.token); }));
    if (dead.size) {
      // A card the person withdrew while the app slept: its token answered «gone», so it was blocking the push-to-start of the
      // very item that just arrived. Start it now (the same new items only; a swiped card never returns for old ones).
      const rest = records.filter((r) => !dead.has(r.token));
      await Promise.all(planLiveSends(rest, queue, fresh, t).filter((send) => send.kind === 'start').map(perform));
    }
    const memo = rememberedKeys(queue, t, deps.graceMs);
    if (!held) {
      const lastOrders = queue.orders.slice(0, 300).map((w) => ({ key: w.key, s: w.sinceMs }));
      const changed = !previous || !Array.isArray(memory.lastOrders) || memo.keys.join() !== previous.join() || memo.floorMs !== (Number(memory.floorMs) || 0)
        || JSON.stringify(lastOrders) !== JSON.stringify(memory.lastOrders || []) || queue.ordersToday !== (Number(memory.lastToday) || 0);
      if (changed) await queueRef.set({ ...memo, lastOrders, lastToday: queue.ordersToday, updatedAtMs: t }, { merge: true });
    }
    const wake = nextWakeAtMs(records.filter((r) => !dead.has(r.token)), queue, t, deps.graceMs);
    if (wake) await deps.bookWake(wake);
  }

  /**
   * «استلمت المحادثة»: the manager's enrolled phone takes the conversation that has waited longest, is not claimed and
   * is not assigned to someone else (src/lib/waClaim.ts).
   */
  async function claim(body: any): Promise<{ status: 200 | 403; claimed: boolean }> {
    const found = await device(body);
    if (!found || found.role !== 'admin') return { status: 403, claimed: false };
    const db = deps.db();
    const snap = await db.collection('whatsappConversations').where('status', '==', 'needs_support').limit(200).get();
    // A conversation known only by a business-scoped id cannot be answered from the console: not one to take.
    const free = (id: string, data: any) => !data.claimedBy && data.identityType !== 'business_scoped_user_id' && !String(id).startsWith('bsuid:')
      && (!data.assignedTo || String(data.assignedTo).toLowerCase() === found.email);
    const waiting = snap.docs
      .map((d: any) => ({ id: d.id, ref: d.ref, data: d.data() || {} }))
      .filter((d: any) => free(d.id, d.data))
      .sort((a: any, b: any) => String(a.data.supportRequestedAt || a.data.lastInboundAt || '').localeCompare(String(b.data.supportRequestedAt || b.data.lastInboundAt || '')));
    for (const candidate of waiting) {
      const claimed = await db.runTransaction(async (tx: any) => {
        const data = (await tx.get(candidate.ref)).data();
        if (!data || data.status !== 'needs_support' || !free(candidate.id, data)) return false;
        tx.set(candidate.ref, deps.claimPatch(found.email), { merge: true });
        return true;
      });
      if (claimed) return { status: 200, claimed: true };
    }
    return { status: 200, claimed: false };
  }

  /** What the Android notification shows (no Live Activity there): the same counts, for the enrolled phone's role. */
  async function stateFor(body: any) {
    const found = await device(body);
    if (!found) return null;
    const queue = await reading(false);
    const state = contentFor(queue, found.role, now()) ?? clearFor(found.role);
    return { role: found.role, state, hash: contentHash(state) };
  }

  return { enroll, registerFcmToken, dismissFcmCard, setPrefs, unenroll, registerCard, unregisterCard, registerStart, removeStart, legacyReport, dispatch, claim, stateFor, touchOrders };
}
