import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('firebase/auth', () => ({
  GoogleAuthProvider: { credential: (id: unknown, at: string) => ({ at }) },
  signInWithCredential: vi.fn(async (_a: unknown, c: { at: string }) => ({ user: { token: c.at } })),
}));

import { gisSignIn, gisReady, WEB_CLIENT_ID } from './gisSignIn';

type Cfg = { client_id: string; callback: (r: any) => void; error_callback: (e: any) => void };
let cfg: Cfg;
let outcome: (c: Cfg) => void;

beforeEach(() => {
  (globalThis as any).google = { accounts: { oauth2: { initTokenClient: (c: Cfg) => { cfg = c; return { requestAccessToken: () => outcome(c) }; } } } };
});

describe('gisSignIn', () => {
  it('signs in to Firebase with the GIS access token from the web client', async () => {
    outcome = (c) => c.callback({ access_token: 'tok' });
    expect(gisReady()).toBe(true);
    const r: any = await gisSignIn({} as any);
    expect(cfg.client_id).toBe(WEB_CLIENT_ID);
    expect(r.user.token).toBe('tok');
  });
  it('maps a blocked popup to auth/popup-blocked (redirect fallback)', async () => {
    outcome = (c) => c.error_callback({ type: 'popup_failed_to_open' });
    await expect(gisSignIn({} as any)).rejects.toMatchObject({ code: 'auth/popup-blocked' });
  });
  it('maps a closed popup to auth/popup-closed-by-user (silent)', async () => {
    outcome = (c) => c.error_callback({ type: 'popup_closed' });
    await expect(gisSignIn({} as any)).rejects.toMatchObject({ code: 'auth/popup-closed-by-user' });
  });
});
