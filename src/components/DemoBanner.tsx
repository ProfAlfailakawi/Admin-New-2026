import React, { useEffect, useState } from 'react';
import { exitDemoMode } from '../lib/demoMode';
import { isDuoScreen } from '../lib/duoMarkers';

/** Follows html[data-device], which duoMarkers rewrites on fold / resize. */
function useIsDuo(): boolean {
  const [duo, setDuo] = useState(isDuoScreen);
  useEffect(() => {
    const sync = () => setDuo(isDuoScreen());
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-device'] });
    sync();
    return () => observer.disconnect();
  }, []);
  return duo;
}

/** Demo mode must never be mistaken for a real session.
 *  `header` (every phone, tablet and desktop): a small chip inside the header, so it takes no
 *  screen height. `floating` (iPhone Duo only): the short line above the dock, placed by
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
