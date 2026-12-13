import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createAdminLive, parsePrefsBody, readPrefs, createLiveAdmission, liveAdmissionMiddleware, liveRateKey, markLiveVerified, type ApnsResult } from '../lib/adminLiveService';
import { assignedToAnother, claimRelease } from '../lib/waClaim';
import { liveTriggerAuth, spacedRunner, triggerClaimsAllowed } from '../lib/liveTrigger';

// A Firestore stand-in: no test reaches the project, APNs or WhatsApp.
function fakeDb() {
  const data = new Map<string, Map<string, any>>();
  const table = (name: string) => data.get(name) ?? data.set(name, new Map()).get(name)!;
  const ref = (name: string, id: string) => ({ id,
    get: async () => ({ exists: table(name).has(id), data: () => table(name).get(id) && { ...table(name).get(id) } }),
    set: async (value: any, options?: { merge?: boolean }) => void table(name).set(id, options?.merge ? { ...table(name).get(id), ...value } : { ...value }),
  });
  const query = (name: string, field?: string, value?: unknown) => ({
    where: (f: string, _op: string, v: unknown) => query(name, f, v),
    limit: () => query(name, field, value),
    get: async () => ({ docs: [...table(name)].filter(([, x]) => !field || x[field] === value).map(([id, x]) => ({ id, ref: ref(name, id), data: () => ({ ...x }) })) }),
  });
  return {
    table,
    collection: (name: string) => ({ doc: (id: string) => ref(name, id), where: (f: string, _op: string, v: unknown) => query(name, f, v) }),
    runTransaction: async (run: any) => run({ get: (r: any) => r.get(), set: (r: any, v: any, o: any) => r.set(v, o) }),
  };
}

const KEY = 'a'.repeat(64);
const PHONE = { deviceId: 'device-0000000001', deviceKey: KEY };
const CARD = '1'.repeat(64);
const START = '2'.repeat(64);
const ADMIN = { uid: 'u', email: 'volcanokw@gmail.com' };

function world(start = Date.UTC(2026, 11, 9, 12)) {
  const db = fakeDb();
  const clock = { now: start };
  const sent: Array<{ token: string; aps: any; priority: number; platform?: string }> = [];
  const wakes: number[] = [];
  const orders: any[] = [];
  const replies = new Map<string, ApnsResult>();
  let broken = false;
  let mirrorOverride: any[] | null = null;
  const bridge: { down: boolean | 'throw' } = { down: false };
  const live = createAdminLive({
    db: () => db,
    loadOrders: async () => { if (broken) throw new Error('read failed'); return { mirror: mirrorOverride ?? orders, newest: [], cutoffMs: 0 }; },
    send: async (token, payload: any, priority, platform) => { sent.push({ token, aps: payload.aps, priority, platform }); return replies.get(token) ?? { sent: true }; },
    canSend: () => true,
    bridgeNeedsLink: async () => { if (bridge.down === 'throw') throw new Error('status unreadable'); return bridge.down; },
    allowedEmail: (email) => email.endsWith('@gmail.com'),
    bookWake: async (at) => void wakes.push(at),
    claimPatch: (email) => ({ mode: 'human', claimedBy: email, claimedAt: new Date(clock.now).toISOString() }),
    graceMs: 10 * 60_000,
    now: () => clock.now,
    sleep: async () => {},
  });
  const loadMirror = (list: any[] | null) => { mirrorOverride = list; };
  const order = (id: string, minutes: number, status = 'pending') => orders.push({ id, status, date: new Date(clock.now - minutes * 60_000).toISOString() });
  return { db, live, clock, sent, wakes, orders, order, replies, loadMirror, bridge, breakReads: () => { broken = true; } };
}
const doc = (w: ReturnType<typeof world>, token: string) => [...w.db.table('apnsAdminLiveTokens').values()].find((d) => d.token === token);

describe('enrolment and tokens', () => {
  it('only an enrolled phone registers, with its own key', async () => {
    const w = world();
    expect(await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' })).toBe(403);
    expect(await w.live.enroll(ADMIN, PHONE)).toBe(true);
    expect(await w.live.registerCard({ ...PHONE, deviceKey: 'b'.repeat(64), token: CARD })).toBe(403);
    expect(await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' })).toBe(200);
    expect(doc(w, CARD)).toMatchObject({ kind: 'activity', role: 'admin', active: true });
    // Only the hash of the key is stored.
    expect(JSON.stringify([...w.db.table('apnsAdminLiveTokens').values()])).not.toContain(KEY);
  });

  it('registers an Android FCM token only to the enrolled allow-listed Firebase identity', async () => {
    const w = world();
    const fcm = 'F'.repeat(160);
    expect(await w.live.registerFcmToken(ADMIN, { ...PHONE, token: fcm })).toBe(false);
    await w.live.enroll(ADMIN, { ...PHONE, moments: '1' });
    expect(await w.live.registerFcmToken({ uid: 'other', email: ADMIN.email }, { ...PHONE, token: fcm })).toBe(false);
    expect(await w.live.registerFcmToken(ADMIN, { ...PHONE, deviceKey: 'b'.repeat(64), token: fcm })).toBe(false);
    expect(await w.live.registerFcmToken(ADMIN, { ...PHONE, token: fcm })).toBe(true);
    expect(doc(w, fcm)).toMatchObject({ platform: 'android', kind: 'start', deviceId: PHONE.deviceId, active: true });
    expect(await w.live.registerFcmToken(ADMIN, { ...PHONE, token: 'short' })).toBe(false);
  });

  it('starts, updates and ends one Android card with the same server state plan', async () => {
    const w = world();
    const fcm = 'F'.repeat(160);
    await w.live.enroll(ADMIN, { ...PHONE, moments: '1' });
    await w.live.registerFcmToken(ADMIN, { ...PHONE, token: fcm });
    w.order('ORD-1', 11);
    await w.live.dispatch();
    expect(w.sent[0]).toMatchObject({ token: fcm, platform: 'android', aps: { event: 'start' } });
    expect(doc(w, fcm)).toMatchObject({ kind: 'activity', platform: 'android' });

    w.order('ORD-2', 11);
    w.live.touchOrders();
    await w.live.dispatch();
    expect(w.sent.some((item) => item.token === fcm && item.aps.event === 'update')).toBe(true);

    w.orders.splice(0);
    w.live.touchOrders();
    await w.live.dispatch();
    w.clock.now += 5 * 60_000;
    w.live.touchOrders();
    await w.live.dispatch();
    expect(w.sent.some((item) => item.token === fcm && item.aps.event === 'end')).toBe(true);
    expect(doc(w, fcm)).toMatchObject({ active: false, ended: true });
  });

  it('an enrolment left alone for a month stops working', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    w.clock.now += 31 * 24 * 3600_000;
    expect(await w.live.registerStart({ ...PHONE, token: START })).toBe(403);
  });

  it('an ended or dead card token is never made active again, whatever an app sends', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    expect(await w.live.unregisterCard({ token: CARD, activityId: 'A' })).toBe(true);
    expect(await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' })).toBe(410);
    // The old app re-sends every token it still holds with end:false.
    await w.live.legacyReport(ADMIN, { token: CARD, kind: 'activity', end: false, pending: 3 });
    expect(doc(w, CARD)).toMatchObject({ active: false, ended: true });

    const dead = '3'.repeat(64);
    await w.live.registerCard({ ...PHONE, token: dead, activityId: 'B' });
    w.replies.set(dead, { sent: false, dead: true });
    w.order('ORD-1', 20);
    await w.live.dispatch();
    expect(doc(w, dead)).toMatchObject({ active: false, dead: true });
    await w.live.legacyReport(ADMIN, { token: dead, kind: 'activity', end: false });
    expect(doc(w, dead)!.active).toBe(false);
  });

  it('stopping creates nothing for a token it never saw', async () => {
    const w = world();
    expect(await w.live.unregisterCard({ token: CARD })).toBe(false);
    expect(await w.live.removeStart({ token: START })).toBe(false);
    expect(w.db.table('apnsAdminLiveTokens').size).toBe(0);
  });

  it('signing out takes the phone and all it registered', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.registerStart({ ...PHONE, token: START });
    expect(await w.live.unenroll(PHONE)).toBe(true);
    expect([...w.db.table('apnsAdminLiveTokens').values()].some((d) => d.active)).toBe(false);
    expect(await w.live.registerStart({ ...PHONE, token: START })).toBe(403);
  });
});

describe('dispatch', () => {
  it('counts from the stored data: push-to-start, update, then end', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.registerStart({ ...PHONE, token: START });
    w.order('ORD-1', 11);
    await w.live.dispatch();
    expect(w.sent.map((s) => [s.token, s.aps.event])).toEqual([[START, 'start']]);

    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    w.order('ORD-2', 12);
    w.live.touchOrders();
    await w.live.dispatch();
    expect(w.sent.at(-1)).toMatchObject({ token: CARD, priority: 10, aps: { event: 'update', 'content-state': { pending: 2, today: 2 } } });

    // The same data again moves nothing: nothing accumulates.
    const before = w.sent.length;
    await w.live.dispatch();
    expect(w.sent.length).toBe(before);
    expect(w.wakes.at(-1)).toBeGreaterThan(w.clock.now);

    for (const o of w.orders) o.status = 'ملغي';
    w.live.touchOrders();
    await w.live.dispatch();
    expect(w.sent.at(-1)!.aps).toMatchObject({ event: 'end', 'content-state': { phase: 'clear' } });
    expect(doc(w, CARD)).toMatchObject({ active: false, ended: true });
  });

  it('a failed read ends no card', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    w.breakReads();
    await expect(w.live.dispatch()).rejects.toThrow('read failed');
    expect(w.sent).toEqual([]);
  });
});

describe('«استلمت المحادثة»', () => {
  const waiting = (w: ReturnType<typeof world>, id: string, at: string, extra: object = {}) =>
    w.db.table('whatsappConversations').set(id, { status: 'needs_support', supportRequestedAt: at, ...extra });

  it('claim, back to the bot, handoff again, then another account replies: never locked out', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    waiting(w, 'one', '2026-12-09T10:00:00Z', { mode: 'human' });
    const conv = () => w.db.table('whatsappConversations').get('one');
    // As waUpsertConversation applies a patch.
    const upsert = (patch: { mode?: string; status?: string }) => w.db.table('whatsappConversations').set('one', { ...conv(), ...patch, ...claimRelease(patch) });

    expect((await w.live.claim(PHONE)).claimed).toBe(true);
    expect(conv()).toMatchObject({ status: 'needs_support', claimedBy: 'volcanokw@gmail.com' });
    expect(conv().assignedTo).toBeUndefined();
    expect(assignedToAnother(conv(), 'partner@gmail.com')).toBe(false);
    expect((await w.live.stateFor(PHONE))!.state.phase).toBe('clear');
    expect((await w.live.claim(PHONE)).claimed).toBe(false);

    upsert({ mode: 'bot', status: 'open' });
    expect(conv().claimedBy).toBe('');
    upsert({ mode: 'human', status: 'needs_support' });
    expect(assignedToAnother(conv(), 'partner@gmail.com')).toBe(false);
    expect((await w.live.stateFor(PHONE))!.state).toMatchObject({ support: 1 });
    // A closed conversation drops its claim too; a reply (status open) keeps it.
    expect(claimRelease({ status: 'closed' })).toEqual({ claimedBy: '', claimedAt: '' });
    expect(claimRelease({ mode: 'human', status: 'open' })).toEqual({});
  });

  it('skips a conversation known only by a business-scoped id', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    waiting(w, 'bsuid:abc', '2026-12-09T09:00:00Z', { identityType: 'business_scoped_user_id' });
    waiting(w, 'real', '2026-12-09T10:00:00Z');
    await w.live.claim(PHONE);
    expect(w.db.table('whatsappConversations').get('real').claimedBy).toBe('volcanokw@gmail.com');
    expect(w.db.table('whatsappConversations').get('bsuid:abc').claimedBy).toBeUndefined();
  });

  it('the enrolled manager takes the one that waited longest and is nobody else’s', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    waiting(w, 'newer', '2026-12-09T11:00:00Z');
    waiting(w, 'taken', '2026-12-09T09:00:00Z', { assignedTo: 'someone@gmail.com' });
    waiting(w, 'oldest', '2026-12-09T10:00:00Z');
    expect(await w.live.claim(PHONE)).toEqual({ status: 200, claimed: true });
    expect(w.db.table('whatsappConversations').get('oldest')).toMatchObject({ status: 'needs_support', mode: 'human', claimedBy: 'volcanokw@gmail.com' });
    expect(w.db.table('whatsappConversations').get('newer').status).toBe('needs_support');
  });

  it('a partner’s phone and a wrong key take nothing', async () => {
    const w = world();
    await w.live.enroll({ uid: 'p', email: 'partner@gmail.com' }, PHONE);
    waiting(w, 'one', '2026-12-09T10:00:00Z');
    expect(await w.live.claim(PHONE)).toEqual({ status: 403, claimed: false });
    expect(await w.live.claim({ ...PHONE, deviceKey: 'c'.repeat(64) })).toEqual({ status: 403, claimed: false });
    expect(w.db.table('whatsappConversations').get('one').status).toBe('needs_support');
  });

  it('the Android notification reads the same counts for the phone’s role', async () => {
    const w = world();
    await w.live.enroll({ uid: 'p', email: 'partner@gmail.com' }, PHONE);
    w.order('ORD-1', 3);
    waiting(w, 'one', '2026-12-09T10:00:00Z');
    expect((await w.live.stateFor(PHONE))!.state).toMatchObject({ pending: 1, phase: 'queue' });
    expect(await w.live.stateFor({ ...PHONE, deviceKey: 'c'.repeat(64) })).toBeNull();
  });
});

describe('wake-ups', () => {
  const claims = { email: 't@p.iam.gserviceaccount.com', email_verified: true, aud: 'https://admin.alturathkw.shop/api/admin-live/heartbeat' };

  it('only the dedicated account, on this service’s own address', async () => {
    expect(triggerClaimsAllowed(claims, claims.email, 'admin.alturathkw.shop')).toBe(true);
    expect(triggerClaimsAllowed({ ...claims, email: 'x@p.iam.gserviceaccount.com' }, claims.email, 'admin.alturathkw.shop')).toBe(false);
    expect(triggerClaimsAllowed({ ...claims, aud: 'https://evil.example/' }, claims.email, 'admin.alturathkw.shop')).toBe(false);
    const status: number[] = [];
    const next = vi.fn();
    const res = { status: (code: number) => { status.push(code); return { end: () => {} }; } };
    const auth = liveTriggerAuth({ serviceAccount: () => claims.email, audienceHosts: () => 'admin.alturathkw.shop', verify: async (t) => { if (t !== 'good') throw new Error(); return claims; } });
    await auth({ headers: {} }, res, next);
    await auth({ headers: { authorization: 'Bearer forged' } }, res, next);
    expect(status).toEqual([401, 401]);
    await auth({ headers: { authorization: 'Bearer good' } }, res, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it('runs are spaced and none is lost', async () => {
    let time = 0;
    const run = vi.fn(async () => {});
    const spaced = spacedRunner(run, 5_000, () => time, async (ms) => { time += ms; });
    await Promise.all([spaced(), spaced(), spaced()]);
    await spaced();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('the alert path does not wait for the card, and a claim is wired to the shared rules', () => {
    const server = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
    expect(server).not.toMatch(/await live\b/);
    expect(server).toMatch(/\.\.\.claimRelease\(patch\),/);
    expect(server).toMatch(/if \(assignedToAnother\(conversationBeforeReply,/);
    expect(server).not.toMatch(/claimPatch[\s\S]{0,300}(assignedTo|lastMessageAt):/);
  });

  it('the server routes keep their guards', () => {
    const server = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
    expect(server).toMatch(/app\.post\(\["\/api\/admin-live\/events", "\/api\/admin-live\/heartbeat"\], liveTriggerOnly,/);
    expect(server).toMatch(/liveRoute\("\/api\/admin-live\/enroll"[\s\S]{0,120}liveIdentity\(req\)/);
  });

  it('the setup script targets the container that runs the server and adds no scheduler or paid setting', () => {
    const script = readFileSync(new URL('../../scripts/setup-admin-live-events.sh', import.meta.url), 'utf8');
    expect(script).not.toMatch(/gcloud scheduler|min-instances|no-cpu-throttling|run services update/);
    expect(script).toContain('admin-live-trigger');
  });
});

describe('what the final review found', () => {
  it('a card withdrawn while the app slept does not block the start of the item that just arrived', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.registerStart({ ...PHONE, token: START });
    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    w.order('ORD-1', 11);
    await w.live.dispatch();
    expect(w.sent.map((s) => s.aps.event)).toEqual(['update']);
    // The person swipes the card with the app closed: the server is told nothing. Another order arrives.
    w.replies.set(CARD, { sent: false, dead: true, reason: 'APNS_410 Unregistered' });
    w.order('ORD-2', 12);
    w.live.touchOrders();
    w.clock.now += 6 * 60_000;
    await w.live.dispatch();
    expect(w.sent.map((s) => [s.token, s.aps.event])).toEqual([[CARD, 'update'], [CARD, 'update'], [START, 'start']]);
    expect(doc(w, CARD)).toMatchObject({ active: false, dead: true });
    expect(doc(w, START)).toMatchObject({ lastStartAtMs: w.clock.now });
  });

  it('a withdrawn card is not started again for the same items', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.registerStart({ ...PHONE, token: START });
    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    w.order('ORD-1', 11);
    await w.live.dispatch();
    w.replies.set(CARD, { sent: false, dead: true, reason: 'APNS_410 Unregistered' });
    w.clock.now += 26 * 60_000;
    await w.live.dispatch();
    expect(w.sent.some((s) => s.aps.event === 'start')).toBe(false);
  });

  it('an empty read of the orders ends no card until a second one says the same', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.registerStart({ ...PHONE, token: START });
    w.order('ORD-1', 11);
    await w.live.dispatch();
    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    const before = w.sent.length;
    w.loadMirror([]);
    w.live.touchOrders();
    w.clock.now += 1_000;
    await w.live.dispatch();
    expect(w.sent.slice(before).some((x) => x.aps.event === 'end')).toBe(false);
    expect(w.sent.at(-1)!.aps['content-state']).toMatchObject({ pending: 1 });
    expect(w.wakes.some((at) => at >= w.clock.now + 5 * 60_000)).toBe(true);
    // The list comes back: nothing was lost, the doubt is forgotten.
    w.loadMirror(null);
    w.live.touchOrders();
    w.clock.now += 6 * 60_000;
    await w.live.dispatch();
    expect(w.sent.some((s) => s.aps.event === 'end')).toBe(false);
    expect(w.db.table('adminLive').get('queue')).toMatchObject({ emptyOrdersAtMs: 0 });
    // Empty twice, minutes apart: believed.
    w.loadMirror([]);
    w.live.touchOrders();
    w.clock.now += 1_000;
    await w.live.dispatch();
    w.live.touchOrders();
    w.clock.now += 6 * 60_000;
    await w.live.dispatch();
    expect(w.sent.at(-1)!.aps).toMatchObject({ event: 'end', 'content-state': { phase: 'clear' } });
  });

  it('only one run sends at a time: a second one finds the lease held and books a retry', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.registerStart({ ...PHONE, token: START });
    w.order('ORD-1', 11);
    w.db.table('adminLive').set('lease', { owner: 'another-instance', untilMs: w.clock.now + 30_000 });
    await w.live.dispatch();
    expect(w.sent).toEqual([]);
    expect(w.wakes.at(-1)).toBe(w.clock.now + 60_000);
    // A lease that lapsed (a crashed instance) does not hold anything.
    w.clock.now += 31_000;
    await w.live.dispatch();
    expect(w.sent.map((s) => s.aps.event)).toEqual(['start']);
    expect(w.db.table('adminLive').get('lease')).toMatchObject({ untilMs: 0 });
  });

  it('the lease is given back even when a run fails', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    w.breakReads();
    await expect(w.live.dispatch()).rejects.toThrow('read failed');
    expect(w.db.table('adminLive').get('lease')).toMatchObject({ untilMs: 0 });
  });

  it('the card routes count a caller by its phone, else its sign-in, never by address', () => {
    const keyed = liveRateKey({ body: { deviceId: 'device-0000000001', deviceKey: KEY }, headers: {} });
    expect(keyed).toMatch(/^d:[0-9a-f]{24}$/);
    expect(liveRateKey({ body: { deviceId: 'device-0000000001', deviceKey: 'b'.repeat(64) }, headers: {} })).not.toBe(keyed);
    const a = liveRateKey({ body: { deviceId: 'x' }, headers: { authorization: 'Bearer one' } });
    expect(a).toMatch(/^t:[0-9a-f]{24}$/);
    expect(liveRateKey({ body: {}, headers: { authorization: 'Bearer two' } })).not.toBe(a);
    expect(liveRateKey({ body: {}, headers: {} })).toBe('anonymous');
    expect(a).not.toContain('one');
    expect(keyed).not.toContain(KEY.slice(0, 24));
  });
});

describe('what the code and the setup must agree on', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

  it('every card route passes the limiter, and a saved inbox never moves the card', () => {
    const server = read('../../server.ts');
    expect(server).toMatch(/app\.post\(path, liveLimiter, async/);
    expect(server).not.toMatch(/\/api\/admin-live\/(events|heartbeat)[^\n]*Limiter/);
    expect(server).toMatch(/const liveLimiter = liveAdmissionMiddleware\(liveAdmission\);/);
    const inbox = read('../../apple/ios/App/App/Screens/WhatsAppInbox.swift');
    expect(inbox).toMatch(/private var listIsStale: Bool \{ if case \.loaded\(_, true, _\) = list\.state/);
    expect(inbox).toMatch(/if let all = list\.value\?\.conversations, !listIsStale \{ AdminCompanion\.shared\.updateInbox/);
  });

  it('the names the server books and trusts are the ones the setup script creates', () => {
    const server = read('../../server.ts');
    const script = read('../../scripts/setup-admin-live-events.sh');
    const value = (name: string) => new RegExp(`^${name}=(\\S+)`, 'm').exec(script)![1];
    const project = value('PROJECT'), region = value('REGION'), queue = value('QUEUE'), sa = value('SA_NAME');
    expect(server).toContain(`projects/${project}/locations/${region}/queues/${queue}`);
    expect(server).toContain(`${sa}@${project}.iam.gserviceaccount.com`);
    expect(server).toContain('/api/admin-live/heartbeat');
    for (const pattern of ["'orders/{docId}'", "'appData/shared_company_data/shards/orders'", "'whatsappConversations/{docId}'"]) expect(script).toContain(pattern);
    expect(script).toContain('--destination-run-path=/api/admin-live/events');
  });

  it('the card layout draws only the fields of the shared state, with no free text from the data', () => {
    const widget = read('../../apple/ios/App/AdminWidgets/AdminLiveActivity.swift');
    const model = read('../../apple/ios/App/Shared/AdminLive.swift');
    const stateBody = model.slice(model.indexOf('struct AdminLiveState'), model.indexOf('var total'));
    const fields = [...stateBody.matchAll(/^    var (\w+):/gm)].map((m) => m[1]).sort();
    expect(fields).toEqual(['event', 'level', 'moment', 'others', 'pending', 'phase', 'since', 'support', 'today']);
    const used = new Set([...widget.matchAll(/\b(?:state|s)\.(\w+)/g)].map((m) => m[1]));
    for (const name of used) expect([...fields, 'total', 'kind']).toContain(name);
    // Nothing the data could carry as words reaches a Text: only the counts and the shared helpers.
    for (const line of widget.split('\n').filter((l) => l.includes('Text(verbatim:'))) {
      expect(line).not.toMatch(/\.(name|phone|address|amount|customer|title|body|message|text)\b/i);
    }
    // The three places a person reads it: Lock Screen, Dynamic Island, small families.
    for (const piece of ['AdminLockScreen(', 'AdminSmall(', 'DynamicIslandExpandedRegion(.bottom)', 'compactTrailing', 'minimal:']) expect(widget).toContain(piece);
    // The day's number is no longer drawn at all, and nothing on the card is money or a payment action.
    expect(widget).not.toMatch(/\.today\b/);
    expect(widget).not.toMatch(/PayIntent|settle|refund|checkout|paymentLink/i);
  });
});

describe('review follow-ups', () => {
  const PHONE_B = { deviceId: 'device-0000000002', deviceKey: 'c'.repeat(64) };
  const START_B = '3'.repeat(64);
  const CARD_B = '4'.repeat(64);

  it('a dead card on one phone never starts a second card on the phone that was just started', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.enroll(ADMIN, PHONE_B);
    await w.live.registerStart({ ...PHONE, token: START });
    await w.live.registerStart({ ...PHONE_B, token: START_B });
    await w.live.registerCard({ ...PHONE_B, token: CARD_B, activityId: 'B' });
    w.replies.set(CARD_B, { sent: false, dead: true, reason: 'APNS_410 Unregistered' });
    w.order('ORD-1', 11);
    await w.live.dispatch();
    const starts = w.sent.filter((s) => s.aps.event === 'start').map((s) => s.token);
    // Phone A (no card) is started once, in the first plan; phone B's dead card then lets B start too: one each, never two for A.
    expect(starts.filter((t) => t === START)).toHaveLength(1);
    expect(starts.filter((t) => t === START_B)).toHaveLength(1);
  });

  it('while an empty read is doubted, a new conversation is still announced and the orders keep their last count', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.registerStart({ ...PHONE, token: START });
    w.order('ORD-1', 11);
    await w.live.dispatch();
    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    w.loadMirror([]);
    w.live.touchOrders();
    w.db.table('whatsappConversations').set('c1', { status: 'needs_support', supportRequestedAt: new Date(w.clock.now).toISOString() });
    await w.live.dispatch();
    expect(w.sent.at(-1)).toMatchObject({ token: CARD, aps: { event: 'update', 'content-state': { pending: 1, support: 1 } } });
  });

  it('a run only gives back the lease it took', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    // Another run holds the lease; this one finds it held and must leave it alone.
    w.db.table('adminLive').set('lease', { owner: 'other-run', untilMs: w.clock.now + 30_000 });
    await w.live.dispatch();
    expect(w.db.table('adminLive').get('lease')).toMatchObject({ owner: 'other-run', untilMs: w.clock.now + 30_000 });
  });
});

describe('the admission of card-route calls', () => {
  it('a flood of invented ids cannot lock out an enrolled phone', () => {
    let t = 0;
    const gate = createLiveAdmission({ now: () => t, perKey: 3, newKeys: 5 });
    expect(gate.admit('phone')).toBe(true);
    gate.confirm('phone');
    let refused = 0;
    for (let i = 0; i < 50; i += 1) if (!gate.admit(`forged-${i}`)) refused += 1;
    expect(refused).toBe(46);
    // The known phone still passes, up to its own allowance.
    expect(gate.admit('phone')).toBe(true);
    expect(gate.admit('phone')).toBe(true);
    expect(gate.admit('phone')).toBe(false);
    // The next window starts afresh.
    t += 5 * 60_000;
    expect(gate.admit('phone')).toBe(true);
    expect(gate.admit('another-new-phone')).toBe(true);
  });

  it('the Eventarc and Cloud Tasks routes do not pass the limiter', () => {
    const server = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
    expect(server).not.toMatch(/app\.post\(\["\/api\/admin-live\/events"[^\n]*liveLimiter/);
  });

  it('a memory from before the last orders were kept waits for the second read instead of ending cards', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.registerStart({ ...PHONE, token: START });
    w.order('ORD-1', 11);
    await w.live.dispatch();
    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    delete w.db.table('adminLive').get('queue')!.lastOrders;
    const before = w.sent.length;
    w.loadMirror([]);
    w.live.touchOrders();
    w.clock.now += 1_000;
    await w.live.dispatch();
    expect(w.sent.length).toBe(before);
  });
});

describe('who becomes known to the limiter', () => {
  const call = (mw: any, body: any, verify: boolean, status = 200) => {
    const handlers: Array<() => void> = [];
    const res: any = { statusCode: status, locals: {}, on: (_e: string, f: () => void) => void handlers.push(f), status(c: number) { this.statusCode = c; return this; }, json() { return this; } };
    let passed = false;
    mw({ body, headers: {} }, res, () => { passed = true; });
    if (passed) { if (verify) markLiveVerified(res); handlers.forEach((f) => f()); }
    return passed;
  };
  const body = (n: number) => ({ deviceId: `forged-device-${String(n).padStart(6, '0')}`, deviceKey: 'f'.repeat(64) });

  it('the routes that answer 200 to anyone never make a key known; a verified call does, and survives a flood', () => {
    const gate = createLiveAdmission({ perKey: 5, newKeys: 20, maxKnown: 10 });
    const mw = liveAdmissionMiddleware(gate);
    const owner = { deviceId: 'owner-device-0000001', deviceKey: 'a'.repeat(64) };
    expect(call(mw, owner, true)).toBe(true);
    // A flood of forged keys on unenroll / unregister / start-token/remove (200, nothing proven): none becomes known.
    for (let i = 0; i < 200; i += 1) call(mw, body(i), false);
    // Still new for the cap, so the cap is full for strangers...
    expect(call(mw, body(9999), false)).toBe(false);
    // ...but the owner's key stays known and passes.
    expect(call(mw, owner, true)).toBe(true);
    expect(call(mw, owner, true)).toBe(true);
  });

  it('the three unconditional routes in server.ts never mark a call verified', () => {
    const server = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
    for (const route of ['unenroll', 'unregister', 'start-token/remove']) {
      const line = server.split('\n').find((l) => l.includes(`liveRoute("/api/admin-live/${route}"`))!;
      expect(line).toBeTruthy();
      expect(line).not.toContain('markLiveVerified');
    }
  });
});

// ── Phase 7: the moments, the person's switches, and «إخفاء» ──────────────────────────────────────────
const MOMENTS = { ...PHONE, moments: '1' };
const content = (w: ReturnType<typeof world>, token: string) => doc(w, token);
const lastState = (w: ReturnType<typeof world>) => w.sent.at(-1)!.aps['content-state'];

describe('the WhatsApp link moment', () => {
  it('a moments phone is started once, with the word card; the queue is the chip behind it', async () => {
    const w = world();
    await w.live.enroll(ADMIN, MOMENTS);
    await w.live.registerStart({ ...PHONE, token: START });
    w.order('ORD-1', 11);
    w.bridge.down = true;
    await w.live.dispatch();
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0].aps).toMatchObject({ event: 'start', alert: { body: 'واتساب يحتاج إعادة ربط' } });
    expect(lastState(w)).toMatchObject({ moment: 'bridge', others: 1, pending: 1 });
    expect(lastState(w).event).toMatch(/^[a-f0-9]{12}$/);
  });

  it('a phone enrolled by an older build keeps exactly the queue card it had', async () => {
    const w = world();
    await w.live.enroll(ADMIN, PHONE);
    await w.live.registerStart({ ...PHONE, token: START });
    w.bridge.down = true;
    await w.live.dispatch();
    expect(w.sent).toEqual([]);
    w.order('ORD-1', 11);
    w.live.touchOrders();
    await w.live.dispatch();
    expect(w.sent).toHaveLength(1);
    expect(lastState(w).moment).toBeUndefined();
    expect(lastState(w).others).toBeUndefined();
  });

  it('the weekly enrolment of an older build never turns the moments off or wipes the switches', async () => {
    const w = world();
    await w.live.enroll(ADMIN, MOMENTS);
    await w.live.setPrefs({ ...PHONE, off: 'queue' });
    await w.live.enroll(ADMIN, PHONE);
    expect(readPrefs(w.db.table('apnsAdminLiveTokens').get(`device_${[...w.db.table('apnsAdminLiveTokens').keys()][0].slice(7)}`))).toMatchObject({ moments: true, off: ['queue'] });
  });

  it('a partner never gets it, and a failed status read neither starts nor clears it', async () => {
    const w = world();
    await w.live.enroll({ uid: 'p', email: 'partner@gmail.com' }, MOMENTS);
    await w.live.registerStart({ ...PHONE, token: START });
    w.bridge.down = true;
    await w.live.dispatch();
    expect(w.sent).toEqual([]);

    const x = world();
    await x.live.enroll(ADMIN, MOMENTS);
    await x.live.registerStart({ ...PHONE, token: START });
    x.bridge.down = 'throw';
    await x.live.dispatch();
    expect(x.sent).toEqual([]);
    x.bridge.down = true;
    await x.live.dispatch();
    expect(x.sent).toHaveLength(1);
    await x.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    x.clock.now += 20 * 60_000;
    x.bridge.down = 'throw';
    await x.live.dispatch();
    expect(x.sent.filter((s) => s.aps.event === 'end')).toEqual([]);
  });

  it('when WhatsApp is linked again the card ends, and the same fault never starts twice', async () => {
    const w = world();
    await w.live.enroll(ADMIN, MOMENTS);
    await w.live.registerStart({ ...PHONE, token: START });
    w.bridge.down = true;
    await w.live.dispatch();
    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    w.bridge.down = false;
    await w.live.dispatch();
    // Held a few minutes first, so a flapping status ends nothing.
    expect(w.sent.at(-1)!.aps.event).not.toBe('end');
    w.clock.now += 4 * 60_000;
    await w.live.dispatch();
    expect(w.sent.at(-1)).toMatchObject({ token: CARD, aps: { event: 'end' } });
  });

  it('flapping keeps one event id; a fault after nobody was listening is a new event with a new start', async () => {
    const w = world();
    await w.live.enroll(ADMIN, MOMENTS);
    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    w.bridge.down = true;
    await w.live.dispatch();
    const event = lastState(w).event;
    w.bridge.down = false; await w.live.dispatch();
    w.clock.now += 60_000; w.bridge.down = true; await w.live.dispatch();
    w.clock.now += 5 * 60_000; await w.live.dispatch();
    expect(w.sent.filter((s) => s.aps.event === 'end')).toEqual([]);
    expect(lastState(w).event).toBe(event);
    // Nobody with a live token: the stored fault is forgotten.
    await w.live.unregisterCard({ token: CARD, activityId: 'A' });
    await w.live.unenroll(PHONE);
    await w.live.dispatch();
    expect(w.db.table('adminLive').get('queue')?.bridgeSinceMs ?? 0).toBe(0);
    w.clock.now += 3 * 3600_000;
    await w.live.enroll(ADMIN, MOMENTS);
    await w.live.registerStart({ ...PHONE, token: START });
    await w.live.dispatch();
    expect(lastState(w).event).not.toBe(event);
  });

  it('two moments at once show one card; the colour warms with the wait and the card is decisive only when new', async () => {
    const w = world();
    await w.live.enroll(ADMIN, MOMENTS);
    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    w.bridge.down = true;
    w.order('ORD-1', 20);
    w.order('ORD-2', 21);
    await w.live.dispatch();
    const first = w.sent.at(-1)!;
    expect(first.priority).toBe(10);
    expect(first.aps['content-state']).toMatchObject({ moment: 'bridge', others: 1, pending: 2 });
    w.clock.now += 31 * 60_000;
    await w.live.dispatch();
    expect(w.sent.at(-1)!.priority).toBe(5);
    expect(w.sent.at(-1)!.aps['content-state'].level).toBe(2);
  });
});

describe('the person’s switches and «إخفاء»', () => {
  it('a hidden event is gone for that event only; a new fault shows again', async () => {
    const w = world();
    await w.live.enroll(ADMIN, MOMENTS);
    await w.live.registerStart({ ...PHONE, token: START });
    await w.live.registerCard({ ...PHONE, token: CARD, activityId: 'A' });
    w.bridge.down = true;
    await w.live.dispatch();
    const event = lastState(w).event;
    expect(await w.live.setPrefs({ ...PHONE, hide: `bridge:${event}` })).toBe(200);
    await w.live.dispatch();
    expect(w.sent.at(-1)).toMatchObject({ token: CARD, aps: { event: 'end' } });
    // The same fault stays hidden; a later one is a new event.
    w.bridge.down = false; await w.live.dispatch();
    w.clock.now += 4 * 60_000; await w.live.dispatch();
    w.clock.now += 3600_000;
    w.bridge.down = true; await w.live.dispatch();
    expect(w.sent.at(-1)).toMatchObject({ token: START, aps: { event: 'start' } });
    expect(lastState(w).event).not.toBe(event);
  });

  it('a switched-off kind is never started or updated; the other still is', async () => {
    const w = world();
    await w.live.enroll(ADMIN, MOMENTS);
    await w.live.registerStart({ ...PHONE, token: START });
    expect(await w.live.setPrefs({ ...PHONE, off: 'bridge' })).toBe(200);
    w.bridge.down = true;
    await w.live.dispatch();
    expect(w.sent).toEqual([]);
    w.order('ORD-1', 11);
    w.live.touchOrders();
    await w.live.dispatch();
    expect(lastState(w).moment).toBeUndefined();
  });

  it('a muted kind and quiet hours start the card without the one sound', async () => {
    const w = world();
    await w.live.enroll(ADMIN, MOMENTS);
    await w.live.registerStart({ ...PHONE, token: START });
    await w.live.setPrefs({ ...PHONE, muted: 'queue' });
    w.order('ORD-1', 11);
    await w.live.dispatch();
    expect(w.sent[0].aps.event).toBe('start');
    expect(w.sent[0].aps.alert).toBeDefined();
    expect(w.sent[0].aps.alert.sound).toBeUndefined();
    expect(w.sent[0].priority).toBe(5);

    const q = world();
    await q.live.enroll(ADMIN, MOMENTS);
    await q.live.registerStart({ ...PHONE, token: START });
    // 12:00 UTC is 15:00 in a +180 zone: inside 14:00-16:00.
    await q.live.setPrefs({ ...PHONE, quiet: `${14 * 60}-${16 * 60}`, tz: '180' });
    q.order('ORD-1', 11);
    await q.live.dispatch();
    expect(q.sent[0].aps.alert).toBeDefined();
    expect(q.sent[0].aps.alert.sound).toBeUndefined();
    expect(q.sent[0].priority).toBe(5);
  });

  it('the prefs body is checked key by key', () => {
    const t = Date.UTC(2026, 11, 9, 12);
    expect(parsePrefsBody({ off: 'queue,<script>' }, t)).toBeNull();
    expect(parsePrefsBody({ hide: 'bridge:zz' }, t)).toBeNull();
    expect(parsePrefsBody({ quiet: '1320-9999', tz: '180' }, t)).toBeNull();
    expect(parsePrefsBody({ quiet: '1320-420', tz: '99999' }, t)).toBeNull();
    expect(parsePrefsBody({ off: 'queue,bridge', muted: 'bridge', quiet: '1320-420', tz: '180' }, t)).toEqual({ off: ['queue', 'bridge'], muted: ['bridge'], quiet: { startMin: 1320, endMin: 420, tzMin: 180 } });
    expect(parsePrefsBody({ quiet: 'off' }, t)).toEqual({ quiet: null });
    // Hidden events are capped and expire after a week.
    let hidden: Array<{ k: string; at: number }> = [{ k: 'bridge:aaaaaaaaaaaa', at: t - 8 * 24 * 3600_000 }];
    for (let i = 0; i < 30; i++) hidden = (parsePrefsBody({ hide: `bridge:${String(i).padStart(12, '0')}` }, t + i, hidden)!.hidden as any);
    expect(hidden.length).toBeLessThanOrEqual(20);
    expect(hidden.some((h) => h.k === 'bridge:aaaaaaaaaaaa')).toBe(false);
  });

  it('only an enrolled phone with its own key can set anything, and nothing outside the lists is stored', async () => {
    const w = world();
    expect(await w.live.setPrefs({ ...PHONE, off: 'queue' })).toBe(403);
    await w.live.enroll(ADMIN, MOMENTS);
    expect(await w.live.setPrefs({ ...PHONE, deviceKey: 'b'.repeat(64), off: 'queue' })).toBe(403);
    expect(await w.live.setPrefs({ ...PHONE, off: 'name,phone' })).toBe(400);
    expect(JSON.stringify([...w.db.table('apnsAdminLiveTokens').values()])).not.toContain('phone');
  });

  it('the prefs route is a limited, verified card route that dispatches after a change', () => {
    const server = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
    const block = server.slice(server.indexOf('liveRoute("/api/admin-live/prefs"'), server.indexOf('liveRoute("/api/admin-live/unenroll"'));
    expect(block).toContain('adminLive.setPrefs');
    expect(block).toContain('markLiveVerified');
    expect(block).toContain('runAdminLive');
    expect(block).not.toContain('await runAdminLive');
  });

  it('the bridge is read from the existing status only, and a heartbeat acts on a change, not on every beat', () => {
    const server = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');
    expect(server).toMatch(/bridgeNeedsLink: async \(\) => \{[\s\S]{0,300}needs_auth/);
    expect(server).toContain('waBridgeNeedsAuthSeen !== needsAuthNow');
  });
});
