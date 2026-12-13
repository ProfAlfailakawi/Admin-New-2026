import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_EMAILS, ADMIN_UIDS, bridgeFault, contentFor, isQuietAt, mayAlert, momentsFor, NO_PREFS, type LivePrefs, eligibleKeys, isLiveToken, liveRoleFor, mergeSiteOrders, newKeys, nextWakeAtMs,
  planLiveSends, readConversations, readSiteOrders, rememberedKeys, type LiveTokenRecord, type QueueReading,
} from '../lib/adminLivePush';
import { buildNativeSnapshot } from '../native/nativeData';
import { vi } from 'vitest';

vi.mock('../firebase', () => ({ auth: {} }));

const NOW = Date.UTC(2026, 11, 9, 12);
const MIN = 60_000;
const GRACE = 10 * MIN;
const ago = (minutes: number) => new Date(NOW - minutes * MIN).toISOString();
const rec = (over: Partial<LiveTokenRecord>): LiveTokenRecord => ({ token: 'ab'.repeat(40), kind: 'activity', role: 'admin', email: 'a@x.com', deviceId: 'phone-1', updatedAtMs: NOW, ...over });
const queue = (orders: number[] = [], conversations: number[] = [], ordersToday = 0): QueueReading => ({
  orders: orders.map((m, i) => ({ key: `o:${i}:${m}`, sinceMs: NOW - m * MIN })),
  conversations: conversations.map((m, i) => ({ key: `c:${i}:${m}`, sinceMs: NOW - m * MIN })),
  ordersToday,
});

const ORDERS = [
  { id: 'ORD-1', status: 'pending', date: ago(40) },
  { id: 'ORD-2', status: 'تم الدفع', date: ago(30) },
  { id: 'ORD-3', status: 'ملغي', date: ago(20) },
  { id: 'ORD-4', status: 'pending', isConvertedToInvoice: true, date: ago(20) },
  { id: 'ORD-5', status: 'pending', date: ago(5) },
  { id: 'ORD-6', status: 'failed', date: ago(5) },
  { id: 'ORD-7', status: 'pending', isDeleted: true, date: ago(5) },
];

describe('counting from the source', () => {
  it('counts exactly what the page calls waiting for payment', () => {
    const { waiting, today } = readSiteOrders(ORDERS, NOW);
    expect(waiting).toHaveLength(3);
    // The app's own rule (AdminLogic.pendingOrders: state "pending", not converted) on the same records.
    const page = buildNativeSnapshot({ orders: ORDERS, products: [] }, 'admin', null);
    expect(page.orders.filter((o) => o.state === 'pending' && !o.converted)).toHaveLength(waiting.length);
    // Today: everything placed today but the cancelled.
    expect(today).toBe(6);
  });

  it('merges the newest orders documents over the mirror as the page does', () => {
    const merged = mergeSiteOrders(
      [{ id: 'A', status: 'pending', note: 'kept' }, { id: 'B', status: 'pending' }],
      [{ id: 'A', status: 'تم الدفع', date: ago(1) }, { id: 'C', status: 'pending', date: ago(1) }, { id: 'OLD', status: 'pending', date: ago(999) }],
      NOW - 60 * MIN,
    );
    expect(merged.map((o) => `${o.id}:${o.status}`)).toEqual(['A:تم الدفع', 'B:pending', 'C:pending']);
    expect(merged[0].note).toBe('kept');
  });

  it('only conversations that need a person, with how long they have waited', () => {
    const waiting = readConversations([{ id: '96550000000', status: 'needs_support', supportRequestedAt: ago(7) }, { id: 'x', status: 'open' }], NOW);
    expect(waiting).toHaveLength(1);
    expect(waiting[0].sinceMs).toBe(NOW - 7 * MIN);
    expect(waiting[0].key).not.toContain('96550000000');
  });

  it('the role decides what is on the card: a partner sees site orders only', () => {
    const q = queue([12], [45], 4);
    expect(contentFor(q, 'admin', NOW)).toMatchObject({ pending: 1, support: 1, level: 2, today: 4, phase: 'queue' });
    const partner = contentFor(q, 'partner', NOW)!;
    expect(partner).toMatchObject({ pending: 1, level: 1 });
    expect(Object.keys(partner)).not.toContain('support');
    expect(Object.keys(partner)).not.toContain('today');
    expect(contentFor(queue([], [3]), 'partner', NOW)).toBeNull();
  });
});

describe('what is new', () => {
  it('an unpaid order starts nothing until the alerts consider it unpaid', () => {
    const q = queue([1, 11], [0]);
    expect(eligibleKeys(q, NOW, GRACE)).toEqual({ orders: ['o:1:11'], conversations: ['c:0:0'], bridge: [] });
    expect([...newKeys(q, ['o:1:11'], NOW, GRACE)]).toEqual(['c:0:0']);
    // The very first run: what has waited for days is not news.
    expect([...newKeys(queue([5000, 11]), null, NOW, GRACE)]).toEqual(['o:1:11']);
  });
});

describe('more waiting than the memory holds', () => {
  it('starts nothing again', () => {
    const q = queue(Array.from({ length: 900 }, (_, i) => 20 + i), [3]);
    const memo = rememberedKeys(q, NOW, GRACE);
    expect(memo.keys).toHaveLength(600);
    expect(memo.floorMs).toBeGreaterThan(0);
    expect(newKeys(q, memo.keys, NOW, GRACE, memo.floorMs).size).toBe(0);
    // Something new is still news.
    const more = { ...q, conversations: [...q.conversations, { key: 'c:new', sinceMs: NOW }] };
    expect([...newKeys(more, memo.keys, NOW, GRACE, memo.floorMs)]).toEqual(['c:new']);
  });
});

describe('what is pushed', () => {
  const fresh = (q: QueueReading) => new Set([...q.orders, ...q.conversations].map((w) => w.key));

  it('updates a card only when it changed, repeats it before it goes stale, and ends it with «clear»', () => {
    const q = queue([12]);
    const [first] = planLiveSends([rec({})], q, fresh(q), NOW);
    expect(first.priority).toBe(10);
    expect(first.payload.aps).toMatchObject({ event: 'update', 'stale-date': NOW / 1000 + 45 * 60, 'relevance-score': 50 });
    expect(first.payload.aps.alert).toBeUndefined();

    const same = rec({ lastHash: first.hash, lastPushAtMs: NOW });
    expect(planLiveSends([same], q, new Set(), NOW + 10 * MIN)).toEqual([]);
    const [beat] = planLiveSends([same], q, new Set(), NOW + 26 * MIN);
    expect(beat.priority).toBe(5);

    const [end] = planLiveSends([same], queue(), new Set(), NOW);
    expect(end.endsToken).toBe(true);
    expect(end.payload.aps).toMatchObject({ event: 'end', 'dismissal-date': NOW / 1000 + 300, 'content-state': { pending: 0, support: 0, phase: 'clear' } });
  });

  it('a card unchanged for two hours is never left to go stale', () => {
    let card = rec({});
    const q = queue([1000]);
    let lastPush = NOW;
    for (let at = NOW; at <= NOW + 120 * MIN; at = nextWakeAtMs([card], q, at, GRACE)) {
      const [send] = planLiveSends([card], q, new Set(), at);
      if (send) {
        expect(at - lastPush).toBeLessThan(45 * MIN);
        lastPush = at;
        card = { ...card, lastHash: send.hash, lastPushAtMs: at };
      }
    }
    expect(NOW + 120 * MIN - lastPush).toBeLessThan(45 * MIN);
  });

  it('starts on every phone of the person that has no card, once, with generic words', () => {
    const start = (deviceId: string, token: string) => rec({ kind: 'start', deviceId, token: token.repeat(40) });
    const q = queue([12]);
    const two = planLiveSends([start('phone-1', 'cd'), start('phone-2', 'ef')], q, fresh(q), NOW);
    expect(two.map((s) => s.kind)).toEqual(['start', 'start']);
    expect(two[0].payload.aps).toMatchObject({ 'attributes-type': 'AdminLiveAttributes', attributes: { identity: { role: 'admin' } }, alert: { body: 'طلب جديد ينتظر الدفع' } });
    // A card on one phone does not stop the other from getting one.
    const mixed = planLiveSends([start('phone-1', 'cd'), start('phone-2', 'ef'), rec({ deviceId: 'phone-1' })], q, fresh(q), NOW);
    expect(mixed.map((s) => `${s.kind}:${s.token.slice(0, 2)}`).sort()).toEqual(['activity:ab', 'start:ef']);
    // Nothing new, or a start that is cooling down: no start.
    expect(planLiveSends([start('phone-1', 'cd')], q, new Set(), NOW)).toEqual([]);
    expect(planLiveSends([{ ...start('phone-1', 'cd'), lastStartAtMs: NOW - 5 * MIN }], q, fresh(q), NOW)).toEqual([]);
  });

  it('nothing on the Lock Screen but counts, an age and the day’s number', () => {
    const q = queue([12], [3], 2);
    const [send] = planLiveSends([rec({})], q, fresh(q), NOW);
    expect(Object.keys(send.payload.aps['content-state'] as object).sort()).toEqual(['level', 'pending', 'phase', 'since', 'support', 'today']);
  });

  it('old tokens are skipped', () => {
    const q = queue([12]);
    expect(planLiveSends([rec({ updatedAtMs: NOW - 13 * 3600 * 1000 })], q, fresh(q), NOW)).toEqual([]);
    // A phone's push-to-start token outlives a night away from the app.
    expect(planLiveSends([rec({ kind: 'start', updatedAtMs: NOW - 48 * 3600 * 1000 })], q, fresh(q), NOW)).toHaveLength(1);
    expect(isLiveToken('zz')).toBe(false);
  });

  it('an active Android FCM card remains eligible beyond the APNs activity-token window', () => {
    const q = queue([12]);
    const android = rec({ platform: 'android', kind: 'activity', updatedAtMs: NOW - 13 * 3600 * 1000, lastHash: 'old', lastPushAtMs: NOW - 30 * MIN });
    const [send] = planLiveSends([android], q, new Set(), NOW);
    expect(send).toMatchObject({ platform: 'android', kind: 'activity' });
    expect(send.payload.aps.event).toBe('update');
    expect(planLiveSends([{ ...android, updatedAtMs: NOW - 31 * 24 * 3600 * 1000 }], q, new Set(), NOW)).toEqual([]);
  });
});

describe('the Swift side of the contract', () => {
  // apple/NativeTests decodes this very file: change a field on one side and one of the two tests fails.
  it('the file the Swift test decodes is what the server sends', () => {
    const contract = JSON.parse(readFileSync(new URL('../../apple/NativeTests/Tests/NativeCoreTests/admin-live-contract.json', import.meta.url), 'utf8'));
    const q = queue([12], [3], 4);
    expect(contract.admin).toEqual(contentFor(q, 'admin', NOW));
    expect(contract.partner).toEqual(contentFor(q, 'partner', NOW));
    const link = { ...queue([12], [3], 4), bridge: bridgeFault(NOW - 22 * MIN) };
    const moments: LivePrefs = { moments: true, off: [], muted: [], hidden: [] };
    expect(contract.bridge).toEqual(contentFor(link, 'admin', NOW, moments));
    expect(contract.bridge.event).toMatch(/^[a-f0-9]{12}$/);
    const only = { ...queue([], [], 4), bridge: bridgeFault(NOW - 22 * MIN) };
    expect(contract.bridgeOnly).toEqual(contentFor(only, 'admin', NOW, moments));
    expect(contract.clear).toEqual(planLiveSends([rec({})], queue(), new Set(), NOW)[0].payload.aps['content-state']);
  });
});

describe('roles', () => {
  it('come from the verified account, as firestore.rules isAdmin', () => {
    expect(liveRoleFor({ uid: '2KVrKwyvmVaKQYc9iiw87xoztrA3' })).toBe('admin');
    expect(liveRoleFor({ uid: 'x', email: 'volcanokw@gmail.com' })).toBe('admin');
    expect(liveRoleFor({ uid: 'x', email: 'partner@example.com' })).toBe('partner');
    expect(liveRoleFor({})).toBe('partner');
  });

  it('the admin list is exactly firestore.rules isAdmin(), and the Live Activity data is admin-only there', () => {
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
    const body = /function isAdmin\(\)\s*\{([\s\S]*?)\n\s*\}/.exec(rules)?.[1] ?? '';
    const uids = [...body.matchAll(/request\.auth\.uid == "([^"]+)"/g)].map(m => m[1]);
    const emails = [...body.matchAll(/request\.auth\.token\.email == "([^"]+)"/g)].map(m => m[1]);
    expect(uids.length).toBeGreaterThan(0);
    expect(new Set(uids)).toEqual(ADMIN_UIDS);
    expect(new Set(emails)).toEqual(ADMIN_EMAILS);
    expect(rules).toMatch(/match \/adminLive\/\{doc\} \{\s*allow read, write: if isAdmin\(\);/);
    expect(rules).toMatch(/!\(collection in \['adminLive', 'apnsAdminLiveTokens'\]\)/);
  });
});

describe('moments (Phase 7)', () => {
  const on: LivePrefs = { moments: true, off: [], muted: [], hidden: [] };
  const withLink = (q: QueueReading, ago = 5): QueueReading => ({ ...q, bridge: bridgeFault(NOW - ago * MIN) });

  it('an older phone never sees the link; a moments admin does, first, with the queue as the count behind it', () => {
    const q = withLink(queue([12], [3], 4));
    expect(contentFor(q, 'admin', NOW)).not.toHaveProperty('moment');
    expect(contentFor(q, 'admin', NOW, on)).toMatchObject({ moment: 'bridge', others: 1, pending: 1, support: 1 });
    expect(contentFor(withLink(queue([], [], 0)), 'admin', NOW, on)).toMatchObject({ moment: 'bridge', pending: 0 });
    expect(contentFor(withLink(queue([], [], 0)), 'admin', NOW, on)).not.toHaveProperty('others');
    expect(contentFor(q, 'partner', NOW, on)).not.toHaveProperty('moment');
  });

  it('what the lock screen state may contain is counts, levels, dates and one opaque id', () => {
    const state = contentFor(withLink(queue([12], [3], 4)), 'admin', NOW, on)!;
    expect(Object.keys(state).sort()).toEqual(['event', 'level', 'moment', 'others', 'pending', 'phase', 'since', 'support', 'today']);
    for (const value of Object.values(state)) expect(['number', 'string']).toContain(typeof value);
    expect(state.event).toMatch(/^[a-f0-9]{12}$/);
  });

  it('off kinds and hidden events remove the moment; a hidden one does not hide a later event', () => {
    const q = withLink(queue([12], [3]));
    const ev = q.bridge!.event;
    expect(momentsFor(q, 'admin', { ...on, off: ['bridge'] }).bridge).toBeNull();
    expect(momentsFor(q, 'admin', { ...on, hidden: [`bridge:${ev}`] }).bridge).toBeNull();
    expect(momentsFor(withLink(queue([12]), 99), 'admin', { ...on, hidden: [`bridge:${ev}`] }).bridge).not.toBeNull();
    expect(momentsFor(q, 'admin', { ...on, off: ['queue'] }).queue).toEqual([]);
    expect(contentFor(queue([12]), 'admin', NOW, { ...on, off: ['queue'] })).toBeNull();
  });

  it('quiet hours wrap midnight, an empty window silences nothing, and a muted kind does not ring', () => {
    const quiet = (startMin: number, endMin: number, tzMin = 0) => ({ startMin, endMin, tzMin });
    expect(isQuietAt(quiet(22 * 60, 7 * 60), Date.UTC(2026, 11, 9, 23))).toBe(true);
    expect(isQuietAt(quiet(22 * 60, 7 * 60), Date.UTC(2026, 11, 9, 12))).toBe(false);
    expect(isQuietAt(quiet(60, 60), NOW)).toBe(false);
    expect(isQuietAt(quiet(14 * 60, 16 * 60, 180), NOW)).toBe(true);
    expect(mayAlert(NO_PREFS, 'queue', NOW)).toBe(true);
    expect(mayAlert({ ...on, muted: ['queue'] }, 'queue', NOW)).toBe(false);
    expect(mayAlert({ ...on, muted: ['queue'] }, 'bridge', NOW)).toBe(true);
  });

  it('static for two hours: nothing is sent between the heartbeat and the colour changes', () => {
    const q = withLink(queue([5], [], 0), 5);
    const card = rec({ prefs: on, lastHash: 'x', lastPushAtMs: NOW });
    const wake = nextWakeAtMs([card], q, NOW, GRACE);
    expect(wake).toBeGreaterThan(NOW);
    expect(wake - NOW).toBeLessThanOrEqual(2 * 3600_000);
  });
});
