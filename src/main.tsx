// Cache Busting 2026-05-07
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import { installLocalStorageDataGuard } from './lib/dataGuard';
import './lib/demoMode'; // installs the fail-closed demo network guard on import
import './lib/duoMarkers'; // iPhone Duo markers on <html>, before App renders
import { installUpdatingWatch } from './lib/updatingNotice';
// A 5xx HTML page on /api is Google's front end mid-deploy: one calm bar, not an error.
installUpdatingWatch();
import App from './App.tsx';
import './index.css';
import './components/dna/dna.css';
import './components/dna/dna-theme.css';
import './components/dna/public-surfaces.css';
import './components/dna/beauty-pass.css';
import './components/dna/ledger.css';
import './motion.css';
import './quality.css';
import './beauty2.css';
import './polish-r4.css';
import './duo-adaptive.css'; // iPhone Duo adaptive pass
import './duo-pattern.css'; // iPhone Duo pattern (html[data-device="duo"] only)
import './duo-stacked.css'; // iPhone Duo inner portrait: preview above the hinge, controls below; keep last
import './dock-motion.css'; // nav capsule motion (Duo) and the phone command button press
import './apple-polish.css'; // phase-1 Apple polish: tab bar, compact header, dark appearance (keep last)
import './design/admin-signature.css'; // «توقيع التراث»: one calm layer; loads after everything
import { installAppUpdate } from './lib/app-update';
import { installNativeStatusBar } from './lib/nativeStatusBar';
import { installMobileTableCards } from './lib/mobileTableCards';
import { installDockMotion } from './utils/dockMotion';

installLocalStorageDataGuard();
// Phone layout: label wide-table cells so they can render as stacked cards (CSS-only on mobile).
installMobileTableCards();

// حركة كبسولة التنقّل على الدوو (بصرية فقط): مؤشّر منزلق للوجهة النشطة وضغطة فورية.
installDockMotion({ dock: '.duo-dock-nav', link: 'button', active: '.is-active' });

// التحديث الذاتي الصامت: بصمة الإصدار، منارتها، ثم التحديث والتصعيد عند اللزوم.
installAppUpdate();
installNativeStatusBar(); // iPhone app only: status-bar text matches the shell colour

// No app-shell service worker, as before Sep 5. firebase-messaging-sw.js is the only
// worker on scope "/" and it owns the push subscription. A second worker on the same
// scope replaced it, and devices stopped showing notifications until reinstalled.

// Clear previous IDB crash flag after 5 seconds of successful boot
setTimeout(() => {
  sessionStorage.removeItem('idb_crash_reloaded');
}, 5000);

// Handle Safari/PWA IndexedDB crash
const handleIndexedDBError = (message: string, event: Event) => {
  if (message.includes('Connection to Indexed Database server lost')) {
    event.preventDefault();
    console.error("IndexedDB connection lost detected.");
    if (!sessionStorage.getItem('idb_crash_reloaded')) {
      sessionStorage.setItem('idb_crash_reloaded', 'true');
      setTimeout(() => window.location.reload(), 500);
    }
  }
};

window.addEventListener('error', (event) => {
  handleIndexedDBError(event.message || '', event);
});

window.addEventListener('unhandledrejection', (event) => {
  handleIndexedDBError(event.reason?.message || '', event);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// Local AI self-training is optional background work. Loading it synchronously held
// the first paint behind code that the user cannot see. Start it after the shell has
// rendered; the timeout fallback keeps the behavior on Safari where idle callbacks
// may be unavailable.
const startAILearning = () => {
  void import('./lib/aiLearningCore')
    .then(({ installAISelfTrainingScheduler }) => installAISelfTrainingScheduler())
    .catch(() => {});
};
if (typeof window.requestIdleCallback === 'function') {
  window.requestIdleCallback(startAILearning, { timeout: 1500 });
} else {
  window.setTimeout(startAILearning, 700);
}
