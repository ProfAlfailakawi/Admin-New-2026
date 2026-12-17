import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { sharedRead } from '../lib/liveTrigger';
import { createGlance, createOwnerDispatch, GLANCE_MIN_GAP_MS, type GlanceRecord, type GlanceStore } from '../lib/widgetGlance';
import { adminWidgetMoment, adminWidgetReading, sameWeekdays, type AdminWidgetSource } from '../lib/adminWidget';

const NOW = Date.parse('2026-12-17T12:00:00+03:00');
const DAY = 86_400_000;
const at = (daysBack: number, minutes = 0) => new Date(NOW - daysBack * DAY - minutes * 60_000).toISOString();
const order = (id: string, date: string, extra: object = {}) => ({ id, date, status: 'pending', customerName: 'فلانة', phone: '99887766', total: 18.5, address: 'السالمية', items: [{ name: 'مجبوس' }], ...extra });

const source: AdminWidgetSource = {
  orders: [
    order('ORD-SECRET-1', at(0, 45)),
    order('ORD-SECRET-2', at(0, 5)),
    order('ORD-3', at(0, 90), { status: 'paid' }),
    order('ORD-4', at(7), { status: 'paid' }), order('ORD-5', at(7), { status: 'paid' }),
    order('ORD-6', at(14), { status: 'paid' }), order('ORD-7', at(21), { status: 'cancelled' }),
    order('ORD-8', at(29), { status: 'paid' }),
  ],
  conversations: [
    { id: '96599887766', status: 'needs_support', supportRequestedAt: at(0, 20), customerName: 'فلانة' },
    { id: '96511111111', status: 'needs_support', claimedBy: 'a@b.c' },
  ],
  bridgeReason: 'needs_auth',
  lastAlertMs: NOW - 60_000,
};

describe('the admin reading', () => {
  it('carries counts and times only', () => {
    const r = adminWidgetReading(source, 'admin', NOW);
    expect(r).toMatchObject({ role: 'admin', day: '2026-12-17', pending: 2, support: 1, today: 3, link: 'scan', past: [0, 0, 1, 2], usual: 1 });
    expect(r.waiting.map((w) => w.kind)).toEqual(['order', 'chat', 'order']);
    expect(Object.keys(r).sort()).toEqual(['alertAt', 'day', 'link', 'past', 'pending', 'role', 'support', 'today', 'usual', 'waiting']);
    const text = JSON.stringify(r);
    for (const forbidden of ['ORD-', 'SECRET', '99887766', '96599887766', 'فلانة', 'السالمية', 'مجبوس', '18.5', 'a@b.c', 'total', 'Paid']) {
      expect(text).not.toContain(forbidden);
    }
  });
  it('gives a partner site orders only', () => {
    const r = adminWidgetReading(source, 'partner', NOW);
    expect(r.support).toBeUndefined();
    expect(r.link).toBeUndefined();
    expect(r.waiting.every((w) => w.kind === 'order')).toBe(true);
    expect(r.pending).toBe(2);
  });
  it('leaves a partner reading alone when only conversations or admin alerts change', () => {
    const before = adminWidgetReading(source, 'partner', NOW);
    expect(before.alertAt).toBeUndefined();
    const after = adminWidgetReading({ ...source, conversations: [], bridgeReason: 'ok', lastAlertMs: NOW }, 'partner', NOW);
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
  });
  it('says no «usual» before four weeks of history', () => {
    expect(sameWeekdays([order('a', at(14))], NOW)).toBeNull();
    expect(adminWidgetReading({ ...source, orders: [order('a', at(0))] }, 'admin', NOW).usual).toBeUndefined();
  });
  it('wakes the widgets for a queue or link change, not for the passing of time', () => {
    const a = adminWidgetMoment(source, NOW).hash;
    expect(adminWidgetMoment(source, NOW + 3_600_000).hash).toBe(a);
    expect(adminWidgetMoment({ ...source, bridgeReason: 'ok' }, NOW).hash).not.toBe(a);
    expect(adminWidgetMoment({ ...source, conversations: [] }, NOW).hash).not.toBe(a);
  });
});

function memory(): GlanceStore & { rows: Map<string, GlanceRecord> } {
  const rows = new Map<string, GlanceRecord>();
  return {
    rows,
    get: async (id) => rows.get(id) ?? null,
    set: async (id, v) => { rows.set(id, v); },
    patch: async (id, v) => { const r = rows.get(id); if (r) rows.set(id, { ...r, ...v }); },
    remove: async (id) => { rows.delete(id); },
    byOwner: async (owner) => [...rows].filter(([, r]) => r.owner === owner).map(([id, record]) => ({ id, record })),
  };
}

describe('the widget key', () => {
  const key = 'a'.repeat(64);
  const allowed = new Set(['boss@x', 'partner@x']);
  const make = () => {
    const store = memory();
    const send = vi.fn(async () => ({ sent: true }));
    const glance = createGlance({
      store, send, now: () => NOW,
      read: async (record) => allowed.has(String(record.scope)) ? { owner: record.owner } : 'refused',
    });
    return { store, send, glance };
  };

  it('opens its own account only, and is refused once withdrawn', async () => {
    const { glance } = make();
    await glance.enroll({ key, owner: 'uid-boss', scope: 'boss@x', language: 'ar', deviceId: 'd1' });
    expect((await glance.snapshot(key, {})).body).toMatchObject({ reading: { owner: 'uid-boss' } });
    expect((await glance.enroll({ key, owner: 'uid-partner', scope: 'partner@x', language: 'ar', deviceId: 'd1' })).status).toBe(403);
    expect((await glance.snapshot('b'.repeat(64), {})).status).toBe(401);
    await glance.revoke(key);
    expect((await glance.snapshot(key, {})).status).toBe(401);
  });
  it('is dropped when the account loses access', async () => {
    const { glance, store } = make();
    await glance.enroll({ key, owner: 'uid-gone', scope: 'gone@x', language: 'ar', deviceId: 'd1' });
    expect((await glance.snapshot(key, {})).status).toBe(401);
    expect(store.rows.size).toBe(0);
  });
  it('pushes a change once, to phones that hold a token', async () => {
    const { glance, send } = make();
    await glance.enroll({ key, owner: 'uid-boss', scope: 'boss@x', language: 'ar', deviceId: 'd1' });
    await glance.snapshot(key, { push: 'c'.repeat(64) });
    let hash = 'one';
    const dispatch = createOwnerDispatch({ owners: async () => ['uid-boss'], changed: (o) => glance.changed(o, { urgent: true }) });
    await dispatch.run((wanted) => new Map([...wanted].map((o) => [o, hash])));
    expect(send).not.toHaveBeenCalled(); // the phone already has this reading
  });
});

describe('a push held back by the gap', () => {
  it('is not remembered as delivered', async () => {
    const store = memory();
    let t = NOW;
    let value = 'one';
    const send = vi.fn(async () => ({ sent: true }));
    const glance = createGlance({ store, send, now: () => t, read: async () => ({ value }) });
    await glance.enroll({ key: 'a'.repeat(64), owner: 'u', language: 'ar', deviceId: 'd1', device: 'c'.repeat(64) });
    const dispatch = createOwnerDispatch({ owners: async () => ['u'], changed: (o) => glance.changed(o), now: () => t });
    const run = () => dispatch.run((wanted) => new Map([...wanted].map((o) => [o, value])));
    await run();
    expect(send).toHaveBeenCalledTimes(1);
    value = 'two';
    t += 60_000;
    // Held back, over and over: never counted as a failure either.
    for (let i = 0; i < 4; i += 1) await run();
    expect(send).toHaveBeenCalledTimes(1);
    t += GLANCE_MIN_GAP_MS;
    await run();
    expect(send).toHaveBeenCalledTimes(2);
    await run();
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('a shared read', () => {
  it('serves those who accept its age, and keeps neither failures nor what is refused', async () => {
    let t = 0;
    const load = vi.fn(async () => t);
    const shared = sharedRead(load, (v) => v !== 100, () => t);
    expect(await shared.read(30)).toBe(0);
    t = 10;
    expect(await shared.read(30)).toBe(0);
    expect(await shared.read(0)).toBe(10);
    shared.drop();
    expect(await shared.read(30)).toBe(10);
    expect(load).toHaveBeenCalledTimes(3);
    t = 100;
    await shared.read(30);
    await shared.read(30);
    expect(load).toHaveBeenCalledTimes(5);
    load.mockRejectedValueOnce(new Error('down'));
    await expect(shared.read(0)).rejects.toThrow('down');
    expect(await shared.read(30)).toBe(100);
  });
});

describe('the server wiring', () => {
  const server = fs.readFileSync('server.ts', 'utf8');
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  it('keeps the widget keys where a partner cannot write', () => {
    expect(server).toContain('firestoreGlanceStore(() => db, "apnsAdminLiveTokens")');
    expect(rules).toMatch(/!\(collection in \['adminLive', 'apnsAdminLiveTokens'\]\)/);
  });
  it('runs the card first, shares its reads, and indexes the owner lookup', () => {
    expect(server).toMatch(/await adminLive\.dispatch\(\);\n\}, 5_000\);/);
    expect(server).toContain('card.catch(() => {}).then(runAdminWidgets)');
    expect(server).toContain('loadNeedsSupport: () => adminNeedsSupport.read(0)');
    const { indexes } = JSON.parse(fs.readFileSync('firestore.indexes.json', 'utf8'));
    expect(indexes.some((i: any) => i.collectionGroup === 'apnsAdminLiveTokens' && i.fields[0].fieldPath === 'owner')).toBe(true);
  });
  it('asks for a signed-in person to enrol, and has both switches', () => {
    expect(server).toMatch(/\/api\/widget\/enroll[\s\S]{0,120}liveIdentity\(req\)/);
    expect(server).toContain('WIDGET_GLANCE !== "off"');
    expect(server).toContain('WIDGET_PUSH !== "off"');
  });
});
