import { createHash } from 'node:crypto';

/** FCM tokens are credentials; accept only bounded opaque tokens, never caller text. */
export const isAdminLiveFcmToken = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 80 && value.length <= 4096 && /^[A-Za-z0-9:_-]+$/.test(value);

/**
 * Convert the exact server-authored ActivityKit state into an FCM data-only payload.
 * The wire vocabulary is deliberately numeric/enum-only: no alert strings, identity,
 * customer content, addresses, amounts, names, or arbitrary object fields cross FCM.
 */
export function adminLiveFcmData(payload: any, role: 'admin' | 'partner') {
  const aps = payload?.aps;
  const state = aps?.['content-state'];
  const action = aps?.event;
  if (!state || !['start', 'update', 'end'].includes(action)) return null;
  const expiresAt = Number(action === 'end' ? aps['dismissal-date'] : aps['stale-date']);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) return null;
  const moment = state.moment === 'bridge' ? 'bridge' : 'queue';
  const integer = (value: unknown, min = 0, max = 1_000_000) => {
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= min && number <= max ? String(number) : '0';
  };
  const since = Number(state.since);
  const queueIdentity = Number.isSafeInteger(since) && since > 0
    ? `queue|${role}|${since}`
    : `queue|${role}|${integer(state.pending)}|${role === 'partner' ? '-1' : integer(state.support)}`;
  const stateHash = createHash('sha256').update(moment === 'bridge' ? JSON.stringify(state) : queueIdentity).digest('hex').slice(0, 24);
  const eventKey = moment === 'bridge' && /^[a-f0-9]{8,24}$/.test(String(state.event || ''))
    ? String(state.event)
    : stateHash;
  const phase = state.phase === 'clear' ? 'clear' : 'queue';
  const data: Record<string, string> = {
    liveVersion: '1',
    liveAction: action,
    liveKind: moment,
    liveKey: eventKey,
    liveExpiresAt: String(expiresAt * 1000),
    liveRole: role,
    livePhase: phase,
    livePending: integer(state.pending),
    liveSupport: role === 'partner' ? '-1' : integer(state.support),
    liveLevel: integer(state.level, 0, 2),
    liveOthers: integer(state.others),
    liveAlert: action === 'start' && aps.alert ? '1' : '0',
  };
  if (Number.isSafeInteger(Number(state.since)) && Number(state.since) > 0) data.liveSince = integer(state.since, 1);
  return data;
}
