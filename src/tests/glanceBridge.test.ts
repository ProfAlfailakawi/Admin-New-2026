import { afterEach, describe, expect, it, vi } from 'vitest';

let listener: (user: any) => void = () => {};
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_a: unknown, cb: (user: any) => void) => { listener = cb; return () => {}; } }));
import { startGlanceBridge } from '../native/glance';

const settle = () => new Promise((r) => setTimeout(r, 0));
const user = (uid: string) => ({ uid, getIdToken: async () => `t-${uid}` });

describe('the Android widgets bridge', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('enrols on sign-in and clears on a switch and on sign-out', async () => {
    const calls: string[] = [];
    const Glance = { enroll: vi.fn(async (o: any) => { calls.push(`enroll ${o.owner} ${o.headers.Authorization}`); }), clear: vi.fn(async () => { calls.push('clear'); }) };
    vi.stubGlobal('Capacitor', { getPlatform: () => 'android', Plugins: { Glance } });
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} });
    const auth: any = { currentUser: null };
    startGlanceBridge(auth);
    for (const next of [user('a'), user('b'), null]) { auth.currentUser = next; listener(next); await settle(); }
    expect(calls).toEqual(['enroll a Bearer t-a', 'clear', 'enroll b Bearer t-b', 'clear']);
  });
  it('does nothing outside Android', () => {
    vi.stubGlobal('Capacitor', { getPlatform: () => 'ios', Plugins: { Glance: {} } });
    listener = () => {};
    startGlanceBridge({} as any)();
  });
});
