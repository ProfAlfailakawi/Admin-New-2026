import { describe, it, expect } from 'vitest';
import {
  alertEventTarget,
  alertTimerTaskId,
  pendingAlertWakeTimes,
  readSignedAlertTimer,
  signAlertTimer,
} from '../lib/alertTimers';

// The "not paid after 10 / 30 minutes" reminders used to wait for a periodic check that
// ran every few minutes at best (and, before that, only while the console was open). Each
// invoice now books its own two wake-ups at creation, and every write to an invoice or
// order raises a Firestore event, so the periodic check is only a safety net.

const MIN = 60_000;

describe('pendingAlertWakeTimes', () => {
  const born = Date.UTC(2026, 11, 9, 12, 5, 43);

  it('books both reminders for a new item, each a few seconds after its stage is due', () => {
    expect(pendingAlertWakeTimes(born, born + 1_000, [10 * MIN, 30 * MIN])).toEqual([
      born + 10 * MIN + 5_000,
      born + 30 * MIN + 5_000,
    ]);
  });

  it('skips a stage that is already due: the caller checks those itself', () => {
    expect(pendingAlertWakeTimes(born, born + 12 * MIN, [10 * MIN, 30 * MIN])).toEqual([born + 30 * MIN + 5_000]);
    expect(pendingAlertWakeTimes(born, born + 31 * MIN, [10 * MIN, 30 * MIN])).toEqual([]);
  });

  it('ignores duplicate or invalid delays and invalid dates', () => {
    expect(pendingAlertWakeTimes(born, born, [10 * MIN, 10 * MIN, Number.NaN, -1])).toEqual([born + 10 * MIN + 5_000]);
    expect(pendingAlertWakeTimes(Number.NaN, born, [10 * MIN])).toEqual([]);
  });
});

describe('alertTimerTaskId', () => {
  it('is the same for two bookings of the same item within the same minute', () => {
    const due = Date.UTC(2026, 11, 9, 12, 15, 48, 100);
    expect(alertTimerTaskId('invoice', 'INV-5149', due)).toBe(alertTimerTaskId('invoice', 'INV-5149', due + 900));
  });

  it('differs between items, kinds and stages, and is a hash rather than a sequence', () => {
    const due = Date.UTC(2026, 11, 9, 12, 15, 48);
    const id = alertTimerTaskId('invoice', 'INV-5149', due);
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(alertTimerTaskId('invoice', 'INV-5150', due)).not.toBe(id);
    expect(alertTimerTaskId('order', 'INV-5149', due)).not.toBe(id);
    expect(alertTimerTaskId('invoice', 'INV-5149', due + 20 * MIN)).not.toBe(id);
  });
});

describe('signed wake-ups', () => {
  const secret = 'test-secret';
  const timer = { kind: 'invoice' as const, id: 'INV-5149', dueAt: '2026-12-09T12:15:48.762Z' };

  it('accepts a wake-up this server signed', () => {
    expect(readSignedAlertTimer(secret, { ...timer, sig: signAlertTimer(secret, timer) })).toEqual(timer);
  });

  it('rejects a changed field, another secret, or a missing secret', () => {
    const sig = signAlertTimer(secret, timer);
    expect(readSignedAlertTimer(secret, { ...timer, id: 'INV-5150', sig })).toBeNull();
    expect(readSignedAlertTimer(secret, { ...timer, dueAt: '2026-12-09T12:16:00.000Z', sig })).toBeNull();
    expect(readSignedAlertTimer('other-secret', { ...timer, sig })).toBeNull();
    expect(readSignedAlertTimer('', { ...timer, sig })).toBeNull();
  });

  it('rejects malformed bodies without throwing', () => {
    expect(readSignedAlertTimer(secret, null)).toBeNull();
    expect(readSignedAlertTimer(secret, 'text')).toBeNull();
    expect(readSignedAlertTimer(secret, { ...timer, kind: 'user', sig: 'a'.repeat(64) })).toBeNull();
    expect(readSignedAlertTimer(secret, { ...timer, dueAt: 'soon', sig: 'a'.repeat(64) })).toBeNull();
    expect(readSignedAlertTimer(secret, { ...timer, sig: 'not-hex' })).toBeNull();
    expect(readSignedAlertTimer(secret, { ...timer, sig: 'a'.repeat(64) })).toBeNull();
  });
});

describe('alertEventTarget', () => {
  it('reads the document from the CloudEvent headers', () => {
    expect(alertEventTarget({ 'ce-document': 'invoices/INV-5148' })).toEqual({ collection: 'invoices', kind: 'invoice', docId: 'INV-5148' });
    expect(alertEventTarget({ 'ce-subject': 'documents/orders/ORD-1794385001961-FQQ1' })).toEqual({ collection: 'orders', kind: 'order', docId: 'ORD-1794385001961-FQQ1' });
  });

  it('ignores other collections, nested documents and requests without an event', () => {
    expect(alertEventTarget({ 'ce-document': 'eventarcProbe/probe1' })).toBeNull();
    expect(alertEventTarget({ 'ce-document': 'invoices/INV-5148/items/1' })).toBeNull();
    expect(alertEventTarget({ 'ce-subject': 'invoices/INV-5148' })).toBeNull();
    expect(alertEventTarget({})).toBeNull();
    expect(alertEventTarget({ 'ce-document': 'invoices/INV 5148\n' })).toBeNull();
    expect(alertEventTarget({ 'ce-document': `invoices/${'9'.repeat(201)}` })).toBeNull();
  });
});
