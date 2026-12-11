import React, { useEffect, useState } from 'react';
import { exitDemoMode } from '../lib/demoMode';
import { isDuoScreen } from '../lib/duoMarkers';
import { isInNativeShell } from '../native/nativeNav';

/** The floating line sits above the web dock. Inside the Apple app shell there is no web dock
 *  (html[data-native-shell]), so there it would lie on the page: the header chip is used instead. */
const floats = () => isDuoScreen() && !isInNativeShell();

/** Follows html[data-device] (duoMarkers rewrites it on fold / resize) and data-native-shell. */
function useIsDuo(): boolean {
  const [duo, setDuo] = useState(floats);
  useEffect(() => {
    const sync = () => setDuo(floats());
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-device', 'data-native-shell'] });
    sync();
    return () => observer.disconnect();
  }, []);
  return duo;
}

/** Demo mode must never be mistaken for a real session.
 *  `header` (every phone, tablet and desktop): a small chip inside the header, so it takes no
 *  screen height. `floating` (iPhone Duo in a browser only): the short line above the dock, placed by
 *  duo-pattern.css. Exactly one of the two renders. */
const DemoBanner: React.FC<{ placement: 'header' | 'floating' }> = ({ placement }) => {
  const duo = useIsDuo();
  if (duo !== (placement === 'floating')) return null;

  if (placement === 'header') {
    return (
      <div dir="rtl" role="status" data-testid="demo-chip" className="demo-chip" title="نسخة تجريبية: بيانات وهمية، لا ترتبط بأي طلبات أو عملاء أو مدفوعات حقيقية">
        <span className="demo-chip__text">تجريبي<span className="sr-only">: نسخة تجريبية ببيانات وهمية</span></span>
        <button type="button" onClick={exitDemoMode} className="demo-chip__exit" aria-label="الخروج من النسخة التجريبية">
          خروج
        </button>
      </div>
    );
  }

  return (
    <div dir="rtl" role="status" data-testid="demo-banner" className="demo-banner">
      <span className="demo-banner__text">
        <span className="demo-banner__long">نسخة تجريبية — بيانات وهمية معزولة، لا ترتبط بأي طلبات أو عملاء أو مدفوعات حقيقية</span>
        <span className="demo-banner__short">نسخة تجريبية — بيانات وهمية</span>
      </span>
      <button type="button" onClick={exitDemoMode} className="demo-banner__exit">
        خروج
      </button>
    </div>
  );
};

export default DemoBanner;
