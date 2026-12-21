/**
 * المظهر: تلقائي (يتبع الجهاز) / نهاري / ليلي.
 *
 * الاختيار يُحفظ في localStorage («ktk_theme») ويُطبَّق قبل أول رسم من سكربت مضمَّن في
 * index.html (نفس المنطق، بلا وميض). هنا: القراءة والتبديل والاستماع لتغيّر مظهر الجهاز،
 * وإعلام الغلاف الأصلي (NativeShell.swift) عبر themePref في جسر التنقّل.
 *
 * الناتج على <html>: data-theme="light|dark" (المحسوم) و data-theme-pref="auto|light|dark"
 * و style.colorScheme، ولون <meta name="theme-color"> لكل وضع.
 */
export type ThemePref = 'auto' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'ktk_theme';
/** ألوان شريط المتصفح: تطابق رأس اللوحة في كل وضع. */
export const THEME_COLORS: Record<ResolvedTheme, string> = { light: '#faf9f5', dark: '#0b111c' };
export const THEME_CHANGE_EVENT = 'ktk-theme-change';

const isPref = (v: unknown): v is ThemePref => v === 'auto' || v === 'light' || v === 'dark';

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    if (isPref(v)) return v;
  } catch { /* storage blocked */ }
  return 'auto';
}

function systemPrefersDark(): boolean {
  try { return !!window.matchMedia?.('(prefers-color-scheme: dark)').matches; } catch { return false; }
}

export function resolveTheme(pref: ThemePref = getThemePref()): ResolvedTheme {
  if (pref === 'auto') return systemPrefersDark() ? 'dark' : 'light';
  return pref;
}

export function applyTheme(pref: ThemePref = getThemePref()): ResolvedTheme {
  const resolved = resolveTheme(pref);
  if (typeof document === 'undefined') return resolved;
  const root = document.documentElement;
  root.setAttribute('data-theme', resolved);
  root.setAttribute('data-theme-pref', pref);
  // «only»: بلا هذه الكلمة يعيد Safari (Adaptive Dark Mode) تلوين النهاري على جهاز ليلي.
  root.style.colorScheme = resolved === 'dark' ? 'dark' : 'only light';
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  metas.forEach((m) => {
    // the media-scoped pair stays as authored (it already covers auto); the plain one follows the choice
    if (!m.media) m.content = THEME_COLORS[resolved];
  });
  if (!metas.length) {
    const m = document.createElement('meta');
    m.name = 'theme-color';
    m.content = THEME_COLORS[resolved];
    document.head.appendChild(m);
  }
  try {
    window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: { pref, resolved } }));
  } catch { /* old WebView */ }
  return resolved;
}

export function setThemePref(pref: ThemePref): ResolvedTheme {
  try {
    if (pref === 'auto') localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch { /* storage blocked: still applies for this visit */ }
  return applyTheme(pref);
}

let installed = false;
/** يطبّق المظهر ويتابع تغيّر مظهر الجهاز (في الوضع التلقائي) والتبديل من تبويب آخر. */
export function installTheme(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  applyTheme();
  const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
  const onSystem = () => { if (getThemePref() === 'auto') applyTheme('auto'); };
  if (mq?.addEventListener) mq.addEventListener('change', onSystem);
  else if (mq && (mq as any).addListener) (mq as any).addListener(onSystem);
  window.addEventListener('storage', (e) => { if (e.key === THEME_STORAGE_KEY) applyTheme(); });
}
