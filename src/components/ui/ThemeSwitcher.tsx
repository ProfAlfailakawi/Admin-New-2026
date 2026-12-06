import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import {
  THEME_CHANGE_EVENT,
  getThemePref,
  resolveTheme,
  setThemePref,
  type ThemePref,
} from '../../lib/theme';

const OPTIONS: { value: ThemePref; label: string; Icon: typeof Sun }[] = [
  { value: 'auto', label: 'تلقائي', Icon: Monitor },
  { value: 'light', label: 'نهاري', Icon: Sun },
  { value: 'dark', label: 'ليلي', Icon: Moon },
];

function subscribe(cb: () => void) {
  window.addEventListener(THEME_CHANGE_EVENT, cb);
  return () => window.removeEventListener(THEME_CHANGE_EVENT, cb);
}
const snapshot = () => `${getThemePref()}:${resolveTheme()}`;

/** الاختيار الحالي والمظهر المحسوم، ويتحدّث مع كل تبديل (من أي مكان). */
export function useThemePref(): { pref: ThemePref; resolved: 'light' | 'dark' } {
  const s = useSyncExternalStore(subscribe, snapshot, () => 'auto:light');
  const [pref, resolved] = s.split(':') as [ThemePref, 'light' | 'dark'];
  return { pref, resolved };
}

/** «المظهر»: تلقائي / نهاري / ليلي كمفتاح مقسّم (الإعدادات والقائمة الجانبية). */
export function ThemeSegmented({ className = '', compact = false }: { className?: string; compact?: boolean }) {
  const { pref } = useThemePref();
  return (
    <div className={`theme-switch ${compact ? 'theme-switch--compact' : ''} ${className}`}>
      <span className="theme-switch__label" id="theme-switch-label">المظهر</span>
      <div className="theme-switch__track" role="radiogroup" aria-labelledby="theme-switch-label">
        {OPTIONS.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={pref === value}
            className={`theme-switch__opt${pref === value ? ' is-active' : ''}`}
            onClick={() => setThemePref(value)}
          >
            <Icon size={15} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** زر المظهر في رأس الصفحة: أيقونة الوضع الحالي وقائمة صغيرة بالخيارات الثلاثة. */
export function ThemeHeaderButton({ className = '' }: { className?: string }) {
  const { pref, resolved } = useThemePref();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const CurrentIcon = pref === 'auto' ? Monitor : resolved === 'dark' ? Moon : Sun;
  const current = OPTIONS.find((o) => o.value === pref)!.label;
  return (
    <div className={`theme-hdr ${className}`} ref={ref}>
      <button
        type="button"
        className="theme-hdr__btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`المظهر: ${current}`}
        title={`المظهر: ${current}`}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
      >
        <CurrentIcon size={18} aria-hidden="true" />
      </button>
      {open && (
        <div className="theme-hdr__menu" role="menu" aria-label="المظهر">
          <div className="theme-hdr__title">المظهر</div>
          {OPTIONS.map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              role="menuitemradio"
              aria-checked={pref === value}
              className={`theme-hdr__item${pref === value ? ' is-active' : ''}`}
              onClick={() => { setThemePref(value); setOpen(false); }}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
              {value === 'auto' && <small>يتبع الجهاز</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
