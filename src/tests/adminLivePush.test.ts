import { describe, expect, it } from 'vitest';
import { alertDelta, applyDelta, contentFor, isLiveToken, planLiveSends, reportedCounts, type LiveTokenRecord } from '../lib/adminLivePush';

const NOW = Date.UTC(2026, 11, 9, 12);
const rec = (over: Partial<LiveTokenRecord>): LiveTokenRecord => ({ token: 'ab'.repeat(40), kind: 'activity', role: 'admin', email: 'a@x.com', active: true, updatedAtMs: NOW, ...over });

describe('admin Live Activity push', () => {
  it('alerts move the counts once, never below zero', () => {
    expect(alertDelta('payment_pending_immediate')).toEqual({ pending: 1 });
    expect(alertDelta('payment_paid')).toEqual({ pending: -1 });
    expect(alertDelta('whatsapp_support')).toEqual({ support: 1 });
    expect(alertDelta('daily_summary')).toBeNull();
    expect(applyDelta({ pending: 0, support: 0 }, { pending: -1 })).toEqual({ pending: 0, support: 0 });
  });

  it('a partner never sees the WhatsApp count', () => {
    expect(contentFor({ pending: 2, support: 3 }, 'partner')).toEqual({ pending: 2, phase: 'queue' });
    expect(contentFor({ pending: 0, support: 3 }, 'partner')).toBeNull();
    expect(contentFor({ pending: 0, support: 3 }, 'admin')).toEqual({ pending: 0, support: 3, phase: 'queue' });
  });

  it('reports set the baseline only when they carry counts', () => {
    expect(reportedCounts({ pending: 3, support: 1 }, { pending: 0, support: 0 })).toEqual({ pending: 3, support: 1 });
    expect(reportedCounts({ pending: 3 }, { pending: 0, support: 5 })).toEqual({ pending: 3, support: 5 });
    expect(reportedCounts({}, { pending: 0, support: 0 })).toBeNull();
    expect(reportedCounts({ pending: -1 }, { pending: 0, support: 0 })).toBeNull();
    expect(isLiveToken('zz')).toBe(false);
  });

  it('a running card is updated, then ended with «clear»; content is counts only', () => {
    const [u] = planLiveSends([rec({})], { pending: 2, support: 0 }, { pending: 1 }, NOW);
    expect(u.kind).toBe('activity');
    expect((u.payload.aps as any).event).toBe('update');
    expect(Object.keys((u.payload.aps as any)['content-state']).sort()).toEqual(['pending', 'phase', 'support']);
    expect((u.payload.aps as any).alert).toBeUndefined();
    const [e] = planLiveSends([rec({})], { pending: 0, support: 0 }, { pending: -1 }, NOW);
    expect((e.payload.aps as any).event).toBe('end');
    expect(e.kind === 'activity' && e.endsToken).toBe(true);
  });

  it('push-to-start only for new work, only where no card runs, with generic words', () => {
    const start = rec({ kind: 'start', token: 'cd'.repeat(40) });
    const [s] = planLiveSends([start], { pending: 1, support: 0 }, { pending: 1 }, NOW);
    expect(s.kind).toBe('start');
    const aps = s.payload.aps as any;
    expect(aps['attributes-type']).toBe('AdminLiveAttributes');
    expect(aps.attributes).toEqual({ identity: { role: 'admin' } });
    expect(aps.alert.body).toBe('طلب جديد ينتظر الدفع');
    expect(planLiveSends([start], { pending: 0, support: 0 }, { pending: -1 }, NOW)).toEqual([]);
    // Same person already has a card: only that card is updated.
    const both = planLiveSends([start, rec({})], { pending: 1, support: 0 }, { pending: 1 }, NOW);
    expect(both.map(x => x.kind)).toEqual(['activity']);
    // A WhatsApp alert never reaches a partner; old tokens are skipped.
    expect(planLiveSends([rec({ role: 'partner' })], { pending: 0, support: 1 }, { support: 1 }, NOW)).toEqual([]);
    expect(planLiveSends([rec({ updatedAtMs: NOW - 13 * 3600 * 1000 })], { pending: 1, support: 0 }, { pending: 1 }, NOW)).toEqual([]);
  });
});
