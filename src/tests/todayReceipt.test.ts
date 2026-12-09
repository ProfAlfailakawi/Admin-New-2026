import { describe, it, expect } from 'vitest';
import { buildTodayReceipt } from '../lib/todayReceipt';

// 2026-12-09 10:00 Kuwait = 07:00 UTC
const NOW = new Date(Date.UTC(2026, 11, 9, 7, 0, 0));

describe('buildTodayReceipt', () => {
  it('counts only the Kuwait calendar day and skips deleted invoices', () => {
    const r = buildTodayReceipt([
      { id: 'a', date: '2026-12-09T05:00:00.000Z', totalAmount: 12.5 },   // 08:00 Kuwait, today
      { id: 'b', date: '2026-12-08T21:30:00.000Z', totalAmount: 3 },      // 00:30 Kuwait, today
      { id: 'c', date: '2026-12-08T20:30:00.000Z', totalAmount: 99 },     // 23:30 Kuwait, yesterday
      { id: 'd', date: '2026-12-09T06:00:00.000Z', totalAmount: 7, isDeleted: true },
    ], NOW);
    expect(r.count).toBe(2);
    expect(r.total).toBe(15.5);
    expect(r.lastAt).toBe('2026-12-09T05:00:00.000Z');
  });

  it('is empty and safe on no data', () => {
    expect(buildTodayReceipt(undefined, NOW)).toEqual({ count: 0, total: 0, lastAt: null });
    expect(buildTodayReceipt([null, { date: 'nonsense' }], NOW).count).toBe(0);
  });

  it('keeps three-decimal KWD precision', () => {
    const r = buildTodayReceipt([
      { date: '2026-12-09T05:00:00.000Z', totalAmount: 0.1 },
      { date: '2026-12-09T05:01:00.000Z', totalAmount: 0.2 },
    ], NOW);
    expect(r.total).toBe(0.3);
  });
});
