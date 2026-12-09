import { describe, it, expect } from 'vitest';
import { buildTodayReceipt, kuwaitDayKey } from '../lib/todayReceipt';

// 2026-12-09 10:00 Kuwait = 07:00 UTC
const NOW = new Date(Date.UTC(2026, 11, 9, 7, 0, 0));
const item = (price: number, quantity = 1) => ({ price, quantity });

describe('buildTodayReceipt', () => {
  it('counts only the Kuwait calendar day and skips deleted invoices', () => {
    const r = buildTodayReceipt([
      { id: 'a', date: '2026-12-09T05:00:00.000Z', paymentStatus: 'paid', items: [item(12.5)] },   // 08:00 Kuwait, today
      { id: 'b', date: '2026-12-08T21:30:00.000Z', paymentStatus: 'paid', items: [item(3)] },      // 00:30 Kuwait, today
      { id: 'c', date: '2026-12-08T20:30:00.000Z', paymentStatus: 'paid', items: [item(99)] },     // 23:30 Kuwait, yesterday
      { id: 'd', date: '2026-12-09T06:00:00.000Z', paymentStatus: 'paid', items: [item(7)], isDeleted: true },
    ], NOW);
    expect(r.count).toBe(2);
    expect(r.total).toBe(15.5);
    expect(r.lastAt).toBe('2026-12-09T05:00:00.000Z');
  });

  it('sales use the dashboard paid rule: unpaid, failed, cancelled and split-pending invoices count but add nothing', () => {
    const r = buildTodayReceipt([
      { date: '2026-12-09T05:00:00.000Z', paymentStatus: 'paid', items: [item(10)], deliveryFee: 1 },
      { date: '2026-12-09T05:10:00.000Z', paymentStatus: 'pending', items: [item(50)] },
      { date: '2026-12-09T05:20:00.000Z', paymentStatus: 'failed', items: [item(50)] },
      { date: '2026-12-09T05:30:00.000Z', status: 'ملغي', items: [item(50)] },
      { date: '2026-12-09T05:40:00.000Z', paymentStatus: 'split_pending', items: [item(50)] },
      { date: '2026-12-09T05:50:00.000Z', items: [item(2)] }, // no payment status, not cancelled: paid (dashboard rule)
    ], NOW);
    expect(r.count).toBe(6);
    expect(r.total).toBe(13);
  });

  it('is empty and safe on no data', () => {
    expect(buildTodayReceipt(undefined, NOW)).toEqual({ count: 0, total: 0, lastAt: null });
    expect(buildTodayReceipt([null, { date: 'nonsense' }], NOW).count).toBe(0);
  });

  it('keeps three-decimal KWD precision', () => {
    const r = buildTodayReceipt([
      { date: '2026-12-09T05:00:00.000Z', paymentStatus: 'paid', items: [item(0.1)] },
      { date: '2026-12-09T05:01:00.000Z', paymentStatus: 'paid', items: [item(0.2)] },
    ], NOW);
    expect(r.total).toBe(0.3);
  });

  it('rolls the day over at Kuwait midnight', () => {
    expect(kuwaitDayKey(new Date(Date.UTC(2026, 11, 9, 20, 59)))).toBe('2026-12-09');
    expect(kuwaitDayKey(new Date(Date.UTC(2026, 11, 9, 21, 1)))).toBe('2026-12-10');
  });
});
