/**
 * Google sign-in in the browser through Google Identity Services (GIS).
 *
 * Why: Firebase's popup/redirect flow goes through https://<project>.firebaseapp.com/__/auth/handler.
 * Safari (iPhone, iPad, Mac) partitions storage per site, so that cross-site handler cannot hand the
 * result back: users saw a blank page after choosing their account. Serving the handler from our own
 * domain needs extra redirect URIs on the OAuth client (Error 400: redirect_uri_mismatch otherwise).
 *
 * GIS opens Google's own popup and returns an access token straight to this page by postMessage,
 * checked against the client's authorized JavaScript origins (admin.alturathkw.shop is one).
 * No handler page, no redirect URI, nothing cross-site to store. The token becomes a Firebase
 * credential via signInWithCredential, so sessions, rules and allow-lists are unchanged.
 */
import { GoogleAuthProvider, signInWithCredential, type Auth, type UserCredential } from 'firebase/auth';

// The project's Web OAuth client (the one Firebase Auth's Google provider uses). Public id, not a secret.
export const WEB_CLIENT_ID = '119610604304-6mrkaas7sdfsjgeobnvu9jb1aps5rt6u.apps.googleusercontent.com';
const GIS_SRC = 'https://accounts.google.com/gsi/client';

interface TokenResponse { access_token?: string; error?: string; error_description?: string }
interface TokenClient { requestAccessToken(o?: { prompt?: string }): void }
interface GisGlobal {
  accounts?: { oauth2?: { initTokenClient(c: {
    client_id: string; scope: string;
    callback: (r: TokenResponse) => void;
    error_callback?: (e: { type?: string; message?: string }) => void;
  }): TokenClient } };
}
const gis = (): GisGlobal | undefined => (globalThis as { google?: GisGlobal }).google;

let loading: Promise<void> | null = null;

/** Load the GIS script early (login screen), so the click can open the popup synchronously. */
export function preloadGis(): Promise<void> {
  if (typeof document === 'undefined') return Promise.reject(new Error('no-document'));
  if (gis()?.accounts?.oauth2) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = GIS_SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { loading = null; reject(new Error('gis-load-failed')); };
    document.head.appendChild(s);
  });
  return loading;
}

export const gisReady = (): boolean => !!gis()?.accounts?.oauth2;

/** Map GIS outcomes onto the Firebase error codes the login screen already understands. */
function authError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

/**
 * Must be called synchronously inside the click handler (popup blockers), with GIS already loaded.
 */
export function gisSignIn(auth: Auth): Promise<UserCredential> {
  const oauth2 = gis()?.accounts?.oauth2;
  if (!oauth2) return Promise.reject(authError('auth/operation-not-supported-in-this-environment', 'gis-not-loaded'));
  return new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: WEB_CLIENT_ID,
      scope: 'openid email profile',
      callback: (r) => {
        if (r.access_token) resolve(r.access_token);
        else reject(authError('auth/popup-closed-by-user', r.error_description || r.error || 'no-token'));
      },
      error_callback: (e) => {
        if (e?.type === 'popup_failed_to_open') reject(authError('auth/popup-blocked', 'popup_failed_to_open'));
        else reject(authError('auth/popup-closed-by-user', e?.type || 'popup_closed'));
      },
    });
    client.requestAccessToken({ prompt: 'select_account' });
  }).then((accessToken) => signInWithCredential(auth, GoogleAuthProvider.credential(null, accessToken)));
}
