/**
 * The I/O of the admin Live Activity: who is enrolled, which tokens are live, counting the queues from the stored data,
 * pushing, and the one action on the card («استلمت المحادثة»). Everything outside is injected, so tests use fakes.
 *
 * Documents in `apnsAdminLiveTokens` (closed to clients by firestore.rules):
 *   device_<hash>  a phone a signed-in manager enrolled: its key's hash, its account and role
 *   <hash>         a push-to-start token or one card's own token
 * `adminLive/queue` remembers which waiting items were already seen, as hashes.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  contentFor, contentHash, isLiveToken, liveRoleFor, mergeSiteOrders, newKeys, nextWakeAtMs, planLiveSends,
  readConversations, readSiteOrders, clearFor, rememberedKeys, type LiveRole, type LiveTokenRecord, type QueueReading,
} from './adminLivePush';

export const ENROLLMENT_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const COLLECTION = 'apnsAdminLiveTokens';

export type ApnsResult = { sent: boolean; dead?: boolean; reason?: string };

export interface AdminLiveDeps {
  db: () => any;
  /** The stored mirror's orders, the newest `orders` documents and the mirror's authoritative-write time. */
  loadOrders: () => Promise<{ mirror: any[]; newest: any[]; cutoffMs: number }>;
  send: (token: string, payload: unknown, priority: 5 | 10) => Promise<ApnsResult>;
  /** Whether pushes can be sent at all (APNs configured). */
  canSend: () => boolean;
  allowedEmail: (email: string) => boolean;
  bookWake: (atMs: number) => Promise<void>;
  /** The fields that move a conversation to the person who took it (server.ts keeps their shape). */
  claimPatch: (email: string) => Record<string, unknown>;
  graceMs: number;
  now?: () => number;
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

const sameHash = (a: string, b: string) => a.length === 64 && b.length === 64 && timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

export function createAdminLive(deps: AdminLiveDeps) {
  const now = deps.now ?? Date.now;
  const col = () => deps.db().collection(COLLECTION);
  let orders: { at: number; value: { waiting: ReturnType<typeof readSiteOrders>['waiting']; today: number } } | null = null;

  async function activeDocs(): Promise<Array<{ ref: any; data: any }>> {
    const snap = await col().where('active', '==', true).get();
    return snap.docs.map((d: any) => ({ ref: d.ref, data: d.data() || {} }));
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
    return { deviceId: credentials.deviceId, email: String(data.email), role: data.role as LiveRole, ref };
  }

  /** `identity` comes from a verified Firebase ID token, never from the body. */
  async function enroll(identity: { uid: string; email: string }, body: any): Promise<boolean> {
    const credentials = readCredentials(body);
    if (!credentials) return false;
    await col().doc(deviceDoc(credentials.deviceId)).set({
      kind: 'device', active: true, keyHash: sha(credentials.deviceKey), email: identity.email, role: liveRoleFor(identity), updatedAtMs: now(),
    });
    return true;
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
      orders = { at: t, value: readSiteOrders(mergeSiteOrders(source.mirror, source.newest, source.cutoffMs), t) };
    }
    const snap = await deps.db().collection('whatsappConversations').where('status', '==', 'needs_support').limit(200).get();
    return {
      orders: orders.value.waiting,
      ordersToday: orders.value.today,
      conversations: readConversations(snap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })), t),
    };
  }

  let ordersDirty = true;
  /** The orders changed: the next run reads them again. */
  const touchOrders = () => { ordersDirty = true; };

  /** One pass: count, compare with what each card last showed, push, remember, book the next wake-up. */
  async function dispatch(): Promise<void> {
    if (!deps.db() || !deps.canSend()) return;
    const docs = await activeDocs();
    const byToken = new Map<string, { ref: any; data: any }>();
    const records: LiveTokenRecord[] = [];
    for (const doc of docs) {
      const x = doc.data;
      if ((x.kind !== 'start' && x.kind !== 'activity') || !isLiveToken(x.token) || (x.role !== 'admin' && x.role !== 'partner')) continue;
      if (!deps.allowedEmail(String(x.email || ''))) continue;
      byToken.set(x.token, doc);
      records.push({
        token: x.token, kind: x.kind, role: x.role, email: String(x.email), deviceId: x.deviceId, updatedAtMs: Number(x.updatedAtMs) || 0,
        lastHash: x.lastHash, lastPushAtMs: Number(x.lastPushAtMs) || 0, lastStartAtMs: Number(x.lastStartAtMs) || 0,
      });
    }
    // Nobody to tell: read nothing.
    if (!records.length) return;
    const dirty = ordersDirty;
    ordersDirty = false;
    let queue: QueueReading;
    try { queue = await reading(dirty); } catch (error) { ordersDirty = ordersDirty || dirty; throw error; }
    const t = now();
    const queueRef = deps.db().collection('adminLive').doc('queue');
    const memory = (await queueRef.get()).data() || {};
    const previous: string[] | null = Array.isArray(memory.keys) ? memory.keys : null;
    const fresh = newKeys(queue, previous, t, deps.graceMs, Number(memory.floorMs) || 0);
    const sends = planLiveSends(records, queue, fresh, t);
    await Promise.all(sends.map(async (send) => {
      const doc = byToken.get(send.token);
      if (!doc) return;
      const result = await deps.send(send.token, send.payload, send.priority);
      if (!result.sent) {
        if (result.dead) { await doc.ref.set({ active: false, dead: true }, { merge: true }); doc.data.active = false; }
        else console.warn('[APNS LIVE] send failed:', result.reason);
        return;
      }
      if (send.kind === 'start') { await doc.ref.set({ lastStartAtMs: t }, { merge: true }); return; }
      await doc.ref.set(send.endsToken ? { active: false, ended: true, lastPushAtMs: t } : { lastHash: send.hash, lastPushAtMs: t }, { merge: true });
      const record = records.find((r) => r.token === send.token)!;
      record.lastPushAtMs = t;
      if (send.endsToken) record.updatedAtMs = 0;
    }));
    const memo = rememberedKeys(queue, t, deps.graceMs);
    if (!previous || memo.keys.join() !== previous.join() || memo.floorMs !== (Number(memory.floorMs) || 0)) {
      await queueRef.set({ ...memo, updatedAtMs: t }, { merge: true });
    }
    const wake = nextWakeAtMs(records, queue, t, deps.graceMs);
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

  return { enroll, unenroll, registerCard, unregisterCard, registerStart, removeStart, legacyReport, dispatch, claim, stateFor, touchOrders };
}
