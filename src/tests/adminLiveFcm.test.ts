import { describe, expect, it } from 'vitest';
import { adminLiveFcmData, isAdminLiveFcmToken } from '../lib/adminLiveFcm';

describe('Admin Android Live FCM contract', () => {
  it('creates only bounded data fields from the server-authored state', () => {
    const data = adminLiveFcmData({
      aps: {
        event: 'start', 'stale-date': 1_800_000_000, alert: { title: 'private alert text', body: 'private body' },
        'content-state': { pending: 3, support: 2, phase: 'queue', since: 800_000_000, level: 1, today: 9, moment: 'bridge', event: 'a1b2c3d4' },
        attributes: { identity: { role: 'admin' } },
      },
      customerName: 'حساب خاص', amount: '99 KD', phone: '55512345',
    }, 'admin');

    expect(data).toMatchObject({
      liveVersion: '1', liveAction: 'start', liveKind: 'bridge', liveKey: 'a1b2c3d4',
      liveRole: 'admin', livePending: '3', liveSupport: '2', liveLevel: '1', liveAlert: '1',
    });
    expect(data).not.toHaveProperty('liveToday');
    expect(data).not.toHaveProperty('title');
    expect(data).not.toHaveProperty('body');
    expect(JSON.stringify(data)).not.toMatch(/حساب خاص|99 KD|55512345|private alert text/);
    expect(Object.values(data || {}).every(value => typeof value === 'string')).toBe(true);
  });

  it('rejects malformed payloads and expired or missing event times', () => {
    expect(adminLiveFcmData(null, 'admin')).toBeNull();
    expect(adminLiveFcmData({ aps: { event: 'start', 'content-state': {} } }, 'admin')).toBeNull();
  });

  it('keeps the hide key for the same oldest queue moment across ordinary updates', () => {
    const envelope = (contentState: Record<string, unknown>) => ({
      aps: { event: 'update', 'stale-date': 1_800_000_000, 'content-state': contentState },
    });
    const first = adminLiveFcmData(envelope({ pending: 1, support: 0, phase: 'queue', since: 800_000_000, level: 0 }), 'admin');
    const next = adminLiveFcmData(envelope({ pending: 3, support: 2, phase: 'queue', since: 800_000_000, level: 2 }), 'admin');
    expect(next?.liveKey).toBe(first?.liveKey);
  });

  it('accepts only bounded opaque FCM registration tokens', () => {
    expect(isAdminLiveFcmToken('A'.repeat(160))).toBe(true);
    expect(isAdminLiveFcmToken('short')).toBe(false);
    expect(isAdminLiveFcmToken('A'.repeat(100) + ' person@example.com')).toBe(false);
  });
});
