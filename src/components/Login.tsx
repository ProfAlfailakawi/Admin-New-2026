import React, { useState, useEffect } from 'react';
import { Chrome, DownloadCloud, Share, X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import LogoEngine from './ui/LogoEngine';
import { loginWithGoogle } from '../firebase';
import { enterDemoMode } from '../lib/demoMode';
import { canOfferInstall, installStoreUrl } from '../lib/installBanner';

interface LoginProps {
 onLogin: (mode: 'local' | 'cloud') => void;
 logo?: string;
}

const Login: React.FC<LoginProps> = ({ onLogin, logo }) => {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [isStandalone, setIsStandalone] = useState(true);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showIOSPrompt, setShowIOSPrompt] = useState(false);

  const showInstallToast = async () => {
    const checkStandalone = window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone === true;
    if (checkStandalone || !canOfferInstall()) return;

    const storeUrl = installStoreUrl();
    if (storeUrl) {
      sessionStorage.setItem('pwa_prompt_dismissed', 'true');
      window.location.href = storeUrl;
      return;
    }

    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
          sessionStorage.setItem('pwa_prompt_dismissed', 'true');
          setDeferredPrompt(null);
        } else {
          sessionStorage.setItem('pwa_prompt_dismissed', 'true');
        }
      } catch (e) {
        console.error("PWA prompt error", e);
        setShowIOSPrompt(true);
      }
      return;
    }
    
    setShowIOSPrompt(true);
  };

  useEffect(() => {
    // داخل تطبيق آيفون لا تُسجَّل مستمعات التثبيت ولا يُفتح أي عرض تثبيت.
    if (!canOfferInstall()) return;
    const checkIsStandalone = window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone === true;
    setIsStandalone(checkIsStandalone);
    
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    // One-time prompt on load
    if (!checkIsStandalone && !sessionStorage.getItem('pwa_prompt_dismissed')) {
       // Small timeout to not block initial render
       // Auto-open only where install is actually possible: the browser offered an
       // install prompt, or iOS Safari (manual "Add to Home Screen"). Elsewhere the
       // install sheet stays reachable from the manual install button.
       const ua = window.navigator.userAgent || '';
       const isIOSSafari = /iphone|ipad|ipod/i.test(ua) && /safari/i.test(ua) && !/crios|fxios|edgios|opios/i.test(ua);
       setTimeout(() => {
         if (!installStoreUrl() && (deferredPrompt || isIOSSafari)) showInstallToast();
       }, 2000);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, [deferredPrompt]);
  
  const handleCloseIOSPrompt = () => {
    setShowIOSPrompt(false);
    sessionStorage.setItem('pwa_prompt_dismissed', 'true');
  };

  const handleGoogleLogin = async () => {
    if (loading) return;
    setLoading(true);
    setError('');
    try {
      localStorage.setItem('appMode', 'cloud');
      const result = await loginWithGoogle();
      // null => redirect flow started; the page navigates away and startup handles the result.
      if (result) onLogin('cloud');
    } catch (err: any) {
      const errString = String(err).toLowerCase();
      if (errString.includes('popup-closed-by-user') || errString.includes('cancelled by the user')) {
        return;
      }
      if (errString.includes('unauthorized-domain')) {
        setError('هذا النطاق غير مصرح له بالدخول. أضفه في Firebase Auth.');
        return;
      }
      if (errString.includes('popup-blocked')) {
        setError('النافذة مقيّدة. افتحها في نافذة جديدة أو اسمح بالنوافذ المنبثقة.');
        return;
      }
      if (errString.includes('network-request-failed')) {
        setError('تعذر الاتصال بخوادم الدخول. تأكد من الإنترنت.');
        return;
      }
      if (errString.includes('internal-error')) {
        setError('صار خلل داخلي في الدخول. 1- تأكد من Support Email في Firebase 2- افتح التطبيق بنافذة جديدة.');
        return;
      }
      if (err?.code === 'admin/update-app') {
        setError('حدّث التطبيق من App Store');
        return;
      }
      console.error('Login error:', err);
      setError(`تسجيل الدخول ما ضبط. الخطأ: ${err.message || String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen admin-login-showcase arabic-font" dir="rtl">
      <div className="login-orb login-orb-one" />
      <div className="login-orb login-orb-two" />
      <div className="login-orb login-orb-three" />

      <motion.div
        initial={{ opacity: 0, y: 26, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 90, damping: 18 }}
        className="login-showcase-shell"
      >
        <section className="login-brand-stage">
          <div className="login-stage-grid" />
          <div className="login-stage-content">
            <LogoEngine src={logo} size="xl" variant="royal" className="login-hero-logo" />
            <h1>مطبخ التراث</h1>
            <div className="login-metrics-row">
              <div><strong>جاهز</strong><span>تشغيل دائم</span></div>
              <div><strong>سحابي</strong><span>مزامنة</span></div>
              <div><strong>آمن</strong><span>دخول محمي</span></div>
            </div>
          </div>
        </section>

        <section className="login-form-stage login-form-stage-cloud-first">
          <div className="login-cloud-note">
            النظام سحابي بالكامل. يلزم اتصال فعلي بالسحابة وتسجيل الدخول عبر Google.
          </div>

          <button onClick={handleGoogleLogin} disabled={loading} className="login-google-btn" type="button">
            <Chrome size={20} />
            <span>{loading ? 'نحمّل...' : 'تسجيل الدخول السحابي Google'}</span>
          </button>

          <button onClick={() => enterDemoMode()} className="login-google-btn" type="button" data-testid="enter-demo" style={{ marginTop: 12, background: 'transparent', border: '2px solid currentColor' }}>
            <span>جرّب النسخة التجريبية (بدون حساب)</span>
          </button>
          <p style={{ fontSize: 12, opacity: 0.75, marginTop: 6, textAlign: 'center' }}>
            بيانات وهمية معزولة تماماً — لا تلمس الطلبات أو العملاء أو المدفوعات الحقيقية.
          </p>
          <p className="login-legal-links" style={{ fontSize: 12, opacity: 0.75, marginTop: 10, textAlign: 'center' }}>
            <a href="/privacy-policy.html" style={{ color: 'inherit', textDecoration: 'underline' }}>سياسة الخصوصية</a>
            {' · '}
            <a href="/terms.html" style={{ color: 'inherit', textDecoration: 'underline' }}>شروط الاستخدام</a>
          </p>

          {error && (
            <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="login-error-box">
              <span /> {error}
            </motion.div>
          )}

          {!isStandalone && canOfferInstall() && (
            <button type="button" onClick={showInstallToast} className="login-install-btn" aria-label={installStoreUrl() ? 'حمّل التطبيق' : 'تثبيت التطبيق'}>
              <DownloadCloud size={20} />
            </button>
          )}
        </section>

      </motion.div>

      <AnimatePresence>
        {showIOSPrompt && canOfferInstall() && (
          // Scrolls when the window is shorter than the card (folded landscape, Split View
          // with a pinned panel); my-auto keeps it centred otherwise without clipping its top.
          <div className="login-ios-prompt fixed inset-0 z-[9999] flex items-center justify-center p-4 overflow-y-auto overscroll-contain bg-slate-900/40 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="login-ios-prompt-card bg-[#fbf7ee] rounded-3xl shadow-xl border border-[#d4af37]/40 p-6 max-w-sm w-full my-auto relative"
              dir="rtl"
              role="dialog"
              aria-modal="true"
              aria-label="تثبيت التطبيق"
            >
              <button onClick={handleCloseIOSPrompt} aria-label="إغلاق" className="absolute top-3 left-3 p-3 text-slate-500 hover:text-slate-700 hover:bg-slate-50 rounded-full transition-colors">
                <X size={20} />
              </button>
              <div className="flex items-center gap-3 mb-4 border-b border-slate-100 pb-4">
                <div className="w-10 h-10 bg-[#e3ece5] rounded-full flex items-center justify-center text-[#0f3d1f]">
                  <DownloadCloud size={20} />
                </div>
                <h3 className="font-bold text-lg text-slate-800">تثبيت التطبيق</h3>
              </div>
              <div className="space-y-4">
                <p className="text-slate-600 font-medium text-sm leading-relaxed">
                  لتثبيت التطبيق على جهازك للوصول السريع وتفعيل الإشعارات:
                </p>
                <ul className="text-sm font-medium text-slate-600 space-y-3 p-3 bg-white rounded-2xl border border-[#d4af37]/30 mt-2">
                  <li className="flex items-center gap-2">
                    <span className="w-7 h-7 shrink-0 bg-[#e3ece5] rounded-full flex items-center justify-center text-xs font-bold text-[#0f3d1f]">1</span>
                    <span>اضغط على زر المشاركة <Share size={14} className="inline text-[#0f3d1f] mx-0.5" /> المتصفح</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="w-7 h-7 shrink-0 bg-[#e3ece5] rounded-full flex items-center justify-center text-xs font-bold text-[#0f3d1f]">2</span>
                    <span>اختر "إضافة إلى الشاشة الرئيسية"</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="w-7 h-7 shrink-0 bg-[#e3ece5] rounded-full flex items-center justify-center text-xs font-bold text-[#0f3d1f]">3</span>
                    <span>اضغط "إضافة" في الأعلى</span>
                  </li>
                </ul>
              </div>
              <button onClick={handleCloseIOSPrompt} className="mt-6 w-full min-h-12 py-3 bg-[#0f3d1f] hover:bg-[#17602f] text-white font-bold rounded-xl transition-colors text-sm active:scale-95">
                حسناً، فهمت
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default Login;
