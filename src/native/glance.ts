// ودجت الشاشة الرئيسية في أندرويد (google/android/GlanceKit). الصفحة هي صاحبة الجلسة: تعطي الغلاف إثبات الدخول
// ليصنع مفتاحاً للقراءة فقط (لا يصل المفتاح إلى الصفحة)، وتمسحه عند الخروج أو تبديل الحساب.
// لا تُستدعى clear إلا بعد أن يحسم Firebase الدخول، فالصفحة التي لم تكتمل لا تمسح شيئاً.
import type { Auth, User } from 'firebase/auth';
import { onAuthStateChanged } from 'firebase/auth';

type GlancePlugin = {
  enroll(options: { owner: string; proof: Record<string, string>; headers: Record<string, string> }): Promise<void>;
  clear(): Promise<void>;
};

const plugin = (): GlancePlugin | undefined => {
  const cap = (globalThis as any).Capacitor;
  return cap?.getPlatform?.() === 'android' ? cap.Plugins?.Glance : undefined;
};

/** Returns the unsubscribe. Does nothing outside an Android shell that has the widgets. */
export function startGlanceBridge(auth: Auth): () => void {
  const glance = plugin();
  if (!glance) return () => {};
  let last = '';
  const give = async (user: User) => {
    try {
      const token = await user.getIdToken();
      // Signed out or switched while the token was on its way.
      if (!token || auth.currentUser?.uid !== user.uid) return;
      await glance.enroll({ owner: user.uid, proof: { language: 'ar' }, headers: { Authorization: `Bearer ${token}` } });
    } catch { /* an older shell or no network: the next opening tries again */ }
  };
  const off = onAuthStateChanged(auth, (user) => {
    if (!user) { last = ''; void glance.clear().catch(() => {}); return; }
    const switched = last !== '' && last !== user.uid;
    last = user.uid;
    void (switched ? glance.clear().catch(() => {}) : Promise.resolve()).then(() => give(user));
  });
  // A widget placed while the app was in the background gets its key on the way back.
  const back = () => { if (document.visibilityState === 'visible' && auth.currentUser) void give(auth.currentUser); };
  document.addEventListener('visibilitychange', back);
  return () => { off(); document.removeEventListener('visibilitychange', back); };
}
