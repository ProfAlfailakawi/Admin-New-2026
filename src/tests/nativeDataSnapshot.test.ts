import { describe, expect, it, vi } from 'vitest';

vi.mock('../firebase', () => ({ auth: { currentUser: null } }));

import { buildNativeSnapshot, takeNativeOrderDeepLink, NATIVE_ORDER_LINK_KEY } from '../native/nativeData';

const products = [
  { id: 'p1', name: 'مجبوس دجاج', price: 5, cost: 2, supplierId: 's1', isActive: true, preparationInstructions: 'حار' },
  { id: 'p2', name: 'هريس', price: 3, cost: 1, supplierId: 's2', isActive: true },
  { id: 'p3', name: 'هريس', price: 3, cost: 1, supplierId: 's1', isActive: true },
];
const suppliers = [{ id: 's1', name: 'مطبخ الديرة' }, { id: 's2', name: 'مطبخ الجهراء' }];
const zones = [{ id: 'z1', name: 'الجهراء', cost: 1, profit: 0.5, finalPrice: 1.5, isActive: true }];

const invoice = {
  id: 'INV-1',
  date: '2026-12-06T08:00:00.000Z',
  customerName: 'فهد',
  customerPhone: '55512345',
  paymentStatus: 'paid',
  paymentMethod: 'Cash',
  deliveryType: 'standard',
  deliveryFee: 1.5,
  totalAmount: 12.5,
  items: [
    {
      productId: 'p1', quantity: 2, priceAtTime: 5, itemNotes: 'بدون بصل',
      addons: [
        { name: 'صوص', price: 0.5, calculationType: 'fixed', quantity: 2 },
        { name: 'خبز', price: 0, calculationType: 'fixed' },
        { name: 'مخفي', price: 9, selected: false },
      ],
    },
  ],
  splitType: 'roulette',
  splitParticipants: [{ name: 'علي', phone: '5000' }, 'سالم'],
  rouletteLoser: 'علي',
};

describe('native snapshot (what the Apple screens read)', () => {
  const data = { products, suppliers, zones, invoices: [invoice], orders: [] };

  it('carries add-ons with their totals, the line note, the supplier and the split', () => {
    const s = buildNativeSnapshot(data, 'admin', null);
    const r = s.invoices[0];
    const line = r.lines[0];
    expect(line).toMatchObject({ n: 'مجبوس دجاج', q: 2, p: 5, note: 'بدون بصل', prep: 'حار', s: 'مطبخ الديرة' });
    expect(line.a).toEqual([{ n: 'صوص', q: 2, p: 1 }, { n: 'خبز', q: 1, p: 0 }]);
    expect(r.addonsTotal).toBe(1);
    // Lines + add-ons + delivery now explain the total (the old native subtotal stopped at 10).
    expect(line.p * line.q + r.addonsTotal + r.deliveryFee - r.discount).toBeCloseTo(r.total, 6);
    expect(r.split).toEqual({ kind: 'roulette', participants: ['علي (5000)', 'سالم'], payments: [], loser: 'علي' });
    expect(r.paymentLabel).toBe('نقدي');
    expect(r.deliveryLabel).toBe('بربح');
    expect(r.countedPaid).toBe(true);
  });

  it('gives the admin the profit and never gives it to a partner', () => {
    const admin = buildNativeSnapshot(data, 'admin', null).invoices[0];
    expect(typeof admin.profit).toBe('number');
    expect(admin.profit).toBeGreaterThan(0);
    const partner = buildNativeSnapshot(data, 'partner', null).invoices[0];
    expect('profit' in partner).toBe(false);
    expect(JSON.stringify(buildNativeSnapshot(data, 'partner', null))).not.toContain('profit');
    expect(JSON.stringify(buildNativeSnapshot(data, 'partner', null))).not.toContain('cost');
  });

  it('marks split collection and a paid order that still needs a supplier', () => {
    const orders = [
      { id: 'ORD-1', createdAt: '2026-12-06T08:00:00.000Z', status: 'paid', items: [{ productId: 'p2', name: 'هريس', quantity: 1 }], regionId: 'z1' },
      { id: 'ORD-2', createdAt: '2026-12-06T07:00:00.000Z', status: 'قيد تجميع القطية', items: [{ productId: 'p1', quantity: 1 }] },
      { id: 'ORD-3', createdAt: '2026-12-06T06:00:00.000Z', status: 'paid', items: [{ productId: 'p2', quantity: 1, supplierSelected: true }] },
    ];
    const s = buildNativeSnapshot({ ...data, orders }, 'admin', null);
    const byId = Object.fromEntries(s.orders.map((o) => [o.id, o]));
    expect(byId['ORD-1'].needsSupplier).toBe(true);
    expect(byId['ORD-1'].zone).toBe('الجهراء');
    expect(byId['ORD-2'].splitPending).toBe(true);
    expect(byId['ORD-2'].countedPaid).toBe(false);
    expect(byId['ORD-3'].needsSupplier).toBe(false);
    expect('profit' in byId['ORD-1']).toBe(false);
  });
});

describe('«في الويب» for one site order', () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => { m.delete(k); }, set: (k: string, v: string) => m.set(k, v), m };
  };
  const orders = [{ id: 'ORD-7' }, { id: 'ORD-8' }];

  it('opens the order the shell asked for, once', () => {
    const s = store();
    s.set(NATIVE_ORDER_LINK_KEY, JSON.stringify({ id: 'ORD-8', at: 1000 }));
    expect(takeNativeOrderDeepLink(s, orders, 2000)).toEqual({ id: 'ORD-8' });
    expect(s.m.has(NATIVE_ORDER_LINK_KEY)).toBe(false);
    expect(takeNativeOrderDeepLink(s, orders, 2000)).toBeNull();
  });

  it('waits for orders that are not loaded yet, then opens the order once', () => {
    const s = store();
    s.set(NATIVE_ORDER_LINK_KEY, JSON.stringify({ id: 'ORD-9', at: 1000 }));
    expect(takeNativeOrderDeepLink(s, [], 1500)).toBeNull();
    expect(s.m.has(NATIVE_ORDER_LINK_KEY)).toBe(true);
    expect(takeNativeOrderDeepLink(s, [{ id: 'ORD-9' }], 2000)).toEqual({ id: 'ORD-9' });
    expect(takeNativeOrderDeepLink(s, [{ id: 'ORD-9' }], 2500)).toBeNull();
    // Never found in time: it expires and is cleared.
    s.set(NATIVE_ORDER_LINK_KEY, JSON.stringify({ id: 'X', at: 0 }));
    expect(takeNativeOrderDeepLink(s, orders, 1)).toBeNull();
    expect(takeNativeOrderDeepLink(s, orders, 200_000)).toBeNull();
    expect(s.m.has(NATIVE_ORDER_LINK_KEY)).toBe(false);
  });

  it('ignores a stale, unknown or broken link', () => {
    const s = store();
    s.set(NATIVE_ORDER_LINK_KEY, JSON.stringify({ id: 'ORD-8', at: 0 }));
    expect(takeNativeOrderDeepLink(s, orders, 10 * 60_000)).toBeNull();
    s.set(NATIVE_ORDER_LINK_KEY, '{');
    expect(takeNativeOrderDeepLink(s, orders, 1)).toBeNull();
    expect(s.m.has(NATIVE_ORDER_LINK_KEY)).toBe(false);
    s.set(NATIVE_ORDER_LINK_KEY, '{');
    expect(takeNativeOrderDeepLink(s, orders, 1)).toBeNull();
    expect(takeNativeOrderDeepLink(null, orders)).toBeNull();
  });
});
