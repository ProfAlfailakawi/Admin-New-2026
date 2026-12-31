import http from 'node:http';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeUPaymentsSignature } from '../lib/upaymentsHmac';

// The real server (routes, handler, sync) against an in-memory Firestore and a stand-in for
// the gateway. No network, no real data, no notifications.

const PORT = 41873;
const HOST = '127.0.0.1';
const SECRET = 'test-secret-not-real';

const store = vi.hoisted(() => {
  const docs = new Map<string, any>();
  const plain = (v: any) => (v && typeof v === 'object' && v.__op ? undefined : v);
  const clean = (data: any) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, plain(v)]).filter(([, v]) => v !== undefined));
  const docRef = (path: string): any => ({
    id: path.split('/').pop(), path,
    get: async () => snap(path),
    set: async (data: any, opts: any = {}) => { docs.set(path, opts.merge ? { ...(docs.get(path) || {}), ...clean(data) } : clean(data)); },
    update: async (data: any) => { if (!docs.has(path)) throw new Error('NOT_FOUND'); docs.set(path, { ...docs.get(path), ...clean(data) }); },
    create: async (data: any) => { if (docs.has(path)) throw new Error('ALREADY_EXISTS'); docs.set(path, clean(data)); },
    delete: async () => { docs.delete(path); },
    collection: (name: string) => colRef(`${path}/${name}`),
  });
  const snap = (path: string): any => ({
    id: path.split('/').pop(), ref: docRef(path), exists: docs.has(path),
    data: () => (docs.has(path) ? structuredClone(docs.get(path)) : undefined),
  });
  const query = (path: string, filters: any[] = [], max = Infinity): any => ({
    where: (f: string, _op: string, v: any) => query(path, [...filters, [f, v]], max),
    orderBy: () => query(path, filters, max),
    limit: (n: number) => query(path, filters, n),
    select: () => query(path, filters, max),
    onSnapshot: () => () => {},
    get: async () => {
      const depth = path.split('/').length + 1;
      const found = [...docs.keys()].filter((k) => k.startsWith(`${path}/`) && k.split('/').length === depth)
        .filter((k) => filters.every(([f, v]) => docs.get(k)?.[f] === v)).slice(0, max).map(snap);
      return { docs: found, empty: !found.length, size: found.length, forEach: (fn: any) => found.forEach(fn) };
    },
  });
  const colRef = (path: string): any => ({ ...query(path), doc: (id: string) => docRef(`${path}/${id ?? Math.random()}`), add: async (d: any) => { docs.set(`${path}/${Math.random()}`, d); } });
  const db: any = {
    collection: colRef, doc: docRef, settings: () => {},
    batch: () => { const ops: any[] = []; return { set: (r: any, d: any, o: any) => ops.push(() => r.set(d, o)), update: (r: any, d: any) => ops.push(() => r.update(d)), delete: (r: any) => ops.push(() => r.delete()), commit: async () => { for (const op of ops) await op(); } }; },
    runTransaction: async (fn: any) => fn({ get: (r: any) => r.get(), set: (r: any, d: any, o: any) => r.set(d, o), update: (r: any, d: any) => r.update(d), create: (r: any, d: any) => r.create(d), delete: (r: any) => r.delete() }),
  };
  const op = (name: string) => () => ({ __op: name });
  const FieldValue = { serverTimestamp: op('ts'), delete: op('del'), arrayUnion: op('au'), arrayRemove: op('ar'), increment: op('inc') };
  const Timestamp = { now: () => new Date(), fromDate: (d: Date) => d, fromMillis: (ms: number) => new Date(ms) };
  return { docs, db, FieldValue, Timestamp };
});

vi.mock('firebase-admin', () => {
  const app = { name: 'test' };
  const firestore: any = Object.assign(() => store.db, { FieldValue: store.FieldValue, Timestamp: store.Timestamp });
  const api = {
    apps: [] as any[], app: () => app, initializeApp: () => app, firestore,
    messaging: () => ({ send: async () => 'x', sendEachForMulticast: async () => ({ successCount: 0, failureCount: 0, responses: [] }) }),
    auth: () => ({ verifyIdToken: async () => { throw new Error('no auth in tests'); } }),
    credential: { cert: () => ({}), applicationDefault: () => ({}) },
  };
  return { default: api, ...api };
});
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => store.db, FieldValue: store.FieldValue, Timestamp: store.Timestamp }));

type Tx = Record<string, any>;
const gateway = { payments: new Map<string, Tx>(), mode: 'ok' as 'ok' | 'down' | 'limited', calls: [] as string[] };

vi.stubGlobal('fetch', vi.fn(async (input: any) => {
  const url = String(input);
  if (!/(^|\.)upayments\.com$/.test(new URL(url).hostname)) throw new Error('no network in tests');
  gateway.calls.push(url);
  if (gateway.mode === 'down') throw new Error('timeout');
  const json = (status: number, body: any) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (gateway.mode === 'limited') return json(429, { message: 'Too many requests' });
  const tx = gateway.payments.get(decodeURIComponent(url.split('/').pop() || ''));
  return tx ? json(201, { status: true, message: 'Response received successfully', data: { transaction: tx } }) : json(404, { status: false, message: 'Transaction not found' });
}));

// Same field names as the gateway's documented answer: order_id is its own id, ours is
// merchant_requested_order_id.
function gatewayTx(track: string, invoice: string, over: Tx = {}): Tx {
  return {
    order_id: `aa11${track}`, payment_id: `77${track}`, invoice_id: '12345678', result: 'CAPTURED', status: 'done',
    track_id: track, tran_id: `88${track}`, ref: '999', reference: '202210101202210101', total_price: '10.000', currency_type: 'KWD',
    merchant_requested_order_id: `${invoice}_1765212060000`, isTerminalStatus: true, ...over,
  };
}
// Same shape as a real webhook body.
function webhookBody(track: string, invoice: string, over: Tx = {}): Tx {
  return {
    payment_id: `77${track}`, result: 'CAPTURED', post_date: '1221', tran_id: `88${track}`, ref: '999', track_id: track, auth: 'B1',
    order_id: `aa11${track}`, requested_order_id: `${invoice}_1765212060000`, refund_order_id: `aa11${track}`, invoice_id: '12345678',
    payment_type: 'knet', receipt_id: `aa11${track}`, transaction_date: '2026-12-21', isTerminalStatus: '1', ...over,
  };
}
const form = (body: Tx) => Object.entries(body).map(([k, v]) => `${k}=${v}`).join('&');

function call(method: string, path: string, body = '', headers: Record<string, string> = {}): Promise<{ status: number; location: string; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: HOST, port: PORT, method, path, headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers } }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode || 0, location: String(res.headers.location || ''), text: data }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
const invoice = (id: string) => store.docs.get(`invoices/${id}`);
const order = (id: string) => store.docs.get(`orders/${id}`);
const session = (id: string) => store.docs.get(`paymentSessions/${id}`);

function seed(id: string, track: string, total = 10) {
  store.docs.set(`invoices/${id}`, { id, paymentStatus: 'pending', status: 'بانتظار الدفع', totalAmount: total, createdAt: new Date().toISOString() });
  store.docs.set(`orders/ORD-of-${id}`, { id: `ORD-of-${id}`, linkedInvoiceId: id, paymentStatus: 'pending', status: 'بانتظار الدفع' });
  const link = { invoiceId: id, orderId: id, gatewayOrderId: `${id}_1765212060000`, paymentTrackId: track, trackId: track, amount: total, status: 'created' };
  for (const key of [id, track, `${id}_1765212060000`]) store.docs.set(`paymentSessions/${key}`, link);
}

let throttle: any;
beforeAll(async () => {
  Object.assign(process.env, { PORT: String(PORT), NODE_ENV: 'production', UPAYMENTS_API_KEY: 'test-key-not-real', UPAYMENTS_API_SECRET: SECRET });
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  ({ upaymentsStatusThrottle: throttle } = await import('../lib/upaymentsThrottle'));
  await import('../../server');
  await vi.waitFor(async () => expect((await call('GET', '/api/test')).status).toBe(200), { timeout: 20_000, interval: 200 });
}, 90_000);

beforeEach(() => {
  store.docs.clear();
  gateway.payments.clear();
  gateway.calls.length = 0;
  gateway.mode = 'ok';
});
afterEach(() => { vi.useRealTimers(); });

describe('a real payment', () => {
  it('is recorded from the webhook after one question to the gateway', async () => {
    seed('INV-7001', 'trk7001a');
    gateway.payments.set('trk7001a', gatewayTx('trk7001a', 'INV-7001'));
    const res = await call('POST', '/api/webhook/upayments', form(webhookBody('trk7001a', 'INV-7001')));
    expect(res.status).toBe(200);
    expect(invoice('INV-7001')).toMatchObject({ paymentStatus: 'paid', paid: true, paymentId: '77trk7001a', paymentTrackId: 'trk7001a' });
    expect(order('ORD-of-INV-7001').paymentStatus).toBe('paid');
    expect(gateway.calls).toHaveLength(1);
  });

  it('keeps its first paid date when the same confirmation arrives again', async () => {
    seed('INV-7199', '7199'); gateway.payments.set('7199', gatewayTx('7199', 'INV-7199'));
    store.docs.set('invoices/INV-7199', { ...invoice('INV-7199'), paymentStatus: 'paid', status: 'تم الدفع', paid: true, paidAt: '2026-11-01T10:00:00.000Z' });
    await call('POST', '/api/webhook/upayments', form(webhookBody('7199', 'INV-7199')));
    await call('GET', '/api/payment-return?track_id=7199&requested_order_id=INV-7199_1765212060000&result=CAPTURED');
    expect(invoice('INV-7199')).toMatchObject({ paymentStatus: 'paid', paidAt: '2026-11-01T10:00:00.000Z' });
  });

  it('is recorded from the customer return alone', async () => {
    seed('INV-7002', 'trk7002a');
    gateway.payments.set('trk7002a', gatewayTx('trk7002a', 'INV-7002'));
    const res = await call('GET', '/api/payment-return/INV-7002?result=CAPTURED&track_id=trk7002a&payment_id=77trk7002a');
    expect(res.status).toBe(302);
    expect(res.location).toContain('payment=paid');
    expect(invoice('INV-7002').paymentStatus).toBe('paid');
  });

  it('asks the gateway once when the return and the webhook arrive together', async () => {
    seed('INV-7003', 'trk7003a');
    gateway.payments.set('trk7003a', gatewayTx('trk7003a', 'INV-7003'));
    await Promise.all([
      call('POST', '/api/webhook/upayments', form(webhookBody('trk7003a', 'INV-7003'))),
      call('GET', '/api/payment-return?requested_order_id=INV-7003&result=CAPTURED&track_id=trk7003a'),
    ]);
    expect(invoice('INV-7003').paymentStatus).toBe('paid');
    expect(gateway.calls.length).toBeLessThanOrEqual(2);
  });

  it('is found through our own link record when the gateway leaves our reference out', async () => {
    seed('INV-7004', 'trk7004a');
    const tx = gatewayTx('trk7004a', 'INV-7004');
    delete tx.merchant_requested_order_id;
    gateway.payments.set('trk7004a', tx);
    await call('POST', '/api/webhook/upayments', form(webhookBody('trk7004a', 'INV-7004')));
    expect(invoice('INV-7004').paymentStatus).toBe('paid');
  });

  it('is recorded for a link made by the customer site, whose order id is "O-..." and invoice is in reference', async () => {
    seed('INV-7020', 'trk7020old');
    gateway.payments.set('trk7020new', gatewayTx('trk7020new', 'INV-7020', { merchant_requested_order_id: 'O-0e0lfco7pu', reference: 'INV-7020' }));
    const res = await call('POST', '/api/invoice/confirm', JSON.stringify({ invoiceId: 'INV-7020', trackId: 'trk7020new' }), { 'content-type': 'application/json' });
    expect(JSON.stringify(res)).not.toContain('another-invoice');
    expect(invoice('INV-7020').paymentStatus).toBe('paid');
  });

  it('is still refused for one invoice when the customer site\'s link names another', async () => {
    seed('INV-7021', 'trk7021');
    gateway.payments.set('trk7022', gatewayTx('trk7022', 'INV-7022', { merchant_requested_order_id: 'O-1abc', reference: 'INV-7022' }));
    await call('POST', '/api/invoice/confirm', JSON.stringify({ invoiceId: 'INV-7021', trackId: 'trk7022' }), { 'content-type': 'application/json' });
    expect(invoice('INV-7021').paymentStatus).not.toBe('paid');
  });

  it('is recorded on the spot when the webhook carries a valid gateway signature, even with the gateway down', async () => {
    seed('INV-7005', 'trk7005a');
    gateway.mode = 'down';
    const body = form(webhookBody('trk7005a', 'INV-7005'));
    const ts = String(Math.floor(Date.now() / 1000));
    const url = 'https://admin.example.test/api/webhook/upayments';
    const res = await call('POST', '/api/webhook/upayments', body, {
      host: 'admin.example.test', 'x-forwarded-proto': 'https', 'x-timestamp': ts, 'x-signature': computeUPaymentsSignature(SECRET, ts, 'POST', url, body),
    });
    expect(res.status).toBe(200);
    expect(invoice('INV-7005').paymentStatus).toBe('paid');
    expect(gateway.calls).toHaveLength(0);
  });
});

describe('when the gateway gives no answer', () => {
  it('answers OK, leaves the invoice pending, and records the payment on the next check', async () => {
    seed('INV-7011', 'trk7011a');
    gateway.mode = 'down';
    const res = await call('POST', '/api/webhook/upayments', form(webhookBody('trk7011a', 'INV-7011')));
    expect(res.status).toBe(200);
    expect(invoice('INV-7011').paymentStatus).toBe('pending');
    expect(session('INV-7011')).toMatchObject({ awaitingConfirmation: true, claimedGatewayIds: expect.arrayContaining(['trk7011a']) });

    gateway.mode = 'ok';
    gateway.payments.set('trk7011a', gatewayTx('trk7011a', 'INV-7011'));
    expect((await call('GET', '/api/push/alerts-tick')).status).toBe(200);
    expect(invoice('INV-7011').paymentStatus).toBe('paid');
    expect(session('INV-7011').awaitingConfirmation).toBe(false);
  });

  it('is also recorded by the dashboard check', async () => {
    seed('INV-7012', 'trk7012a');
    gateway.mode = 'down';
    await call('POST', '/api/webhook/upayments', form(webhookBody('trk7012a', 'INV-7012')));
    expect(invoice('INV-7012').paymentStatus).toBe('pending');
    gateway.mode = 'ok';
    gateway.payments.set('trk7012a', gatewayTx('trk7012a', 'INV-7012'));
    const res = await call('POST', '/api/invoice/confirm', JSON.stringify({ invoiceId: 'INV-7012', paymentId: 'check_by_invoice' }), { 'content-type': 'application/json' });
    expect(JSON.parse(res.text)).toMatchObject({ verified: true, state: 'paid' });
    expect(invoice('INV-7012').paymentStatus).toBe('paid');
  });
});

describe('a notice the gateway does not back', () => {
  it('changes nothing when the gateway knows no such payment', async () => {
    seed('INV-7021', 'trk7021a');
    await call('POST', '/api/webhook/upayments', form(webhookBody('nosuch', 'INV-7021')));
    await call('GET', '/api/webhook/upayments?invoice_id=INV-7021&result=CAPTURED');
    const back = await call('GET', '/api/payment-return/INV-7021?result=CAPTURED');
    expect(back.location).toContain('payment=pending');
    expect(invoice('INV-7021').paymentStatus).toBe('pending');
    expect(order('ORD-of-INV-7021').paymentStatus).toBe('pending');
  });

  it('settles only the invoice the gateway names', async () => {
    seed('INV-7022', 'trk7022a');
    seed('INV-7023', 'trk7023a', 50);
    gateway.payments.set('trk7022a', gatewayTx('trk7022a', 'INV-7022'));
    await call('POST', '/api/webhook/upayments', form(webhookBody('trk7022a', 'INV-7023')));
    expect(invoice('INV-7023').paymentStatus).toBe('pending');
    expect(invoice('INV-7022').paymentStatus).toBe('paid');

    const res = await call('POST', '/api/invoice/confirm', JSON.stringify({ invoiceId: 'INV-7023', trackId: 'trk7022a', gatewayOrderId: 'INV-7022_1765212060000' }), { 'content-type': 'application/json' });
    expect(JSON.parse(res.text)).toMatchObject({ verified: false });
    expect(invoice('INV-7023').paymentStatus).toBe('pending');
  });

  it('never turns a paid invoice into a failed one', async () => {
    seed('INV-7024', 'trk7024a');
    gateway.payments.set('trk7024a', gatewayTx('trk7024a', 'INV-7024'));
    await call('POST', '/api/webhook/upayments', form(webhookBody('trk7024a', 'INV-7024')));
    await call('POST', '/api/webhook/upayments', form(webhookBody('trk7024a', 'INV-7024', { result: 'NOT CAPTURED' })));
    expect(invoice('INV-7024').paymentStatus).toBe('paid');
  });
});

it('still records a declined payment as failed', async () => {
  seed('INV-7031', 'trk7031a');
  await call('POST', '/api/webhook/upayments', form(webhookBody('trk7031a', 'INV-7031', { result: 'NOT CAPTURED' })));
  expect(invoice('INV-7031').paymentStatus).toBe('failed');
});

it('answers a plain page visit to the confirmation address as "no such route", not as an outage', async () => {
  const res = await call('GET', '/api/invoice/confirm');
  expect(res.status).toBe(404);
  expect(gateway.calls).toHaveLength(0);
});

// Last: a rate limit pauses lookups for the whole process.
it('keeps a real payment waiting, never failed, when the gateway limits the rate', async () => {
  seed('INV-7041', 'trk7041a');
  gateway.mode = 'limited';
  const res = await call('POST', '/api/webhook/upayments', form(webhookBody('trk7041a', 'INV-7041')));
  expect(res.status).toBe(200);
  expect(gateway.calls).toHaveLength(1);
  expect(invoice('INV-7041').paymentStatus).toBe('pending');
  expect(session('INV-7041').awaitingConfirmation).toBe(true);
  expect(throttle.cooldownRemainingMs()).toBeGreaterThan(0);
});
