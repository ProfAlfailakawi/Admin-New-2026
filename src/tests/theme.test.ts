// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let systemDark = false;
beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  systemDark = false;
  document.head.innerHTML = '<meta name="theme-color" content="#faf9f5">';
  document.documentElement.removeAttribute('data-theme');
  window.matchMedia = ((q: string) => ({
    matches: q.includes('dark') ? systemDark : false,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as any;
});
afterEach(() => vi.restoreAllMocks());

describe('appearance (auto / light / dark)', () => {
  it('defaults to auto and follows the device', async () => {
    const t = await import('../lib/theme');
    expect(t.getThemePref()).toBe('auto');
    expect(t.applyTheme()).toBe('light');
    systemDark = true;
    expect(t.applyTheme()).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.themePref).toBe('auto');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content).toBe(t.THEME_COLORS.dark);
  });

  it('keeps the user choice over the device and persists it', async () => {
    const t = await import('../lib/theme');
    systemDark = true;
    expect(t.setThemePref('light')).toBe('light');
    expect(localStorage.getItem(t.THEME_STORAGE_KEY)).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    // بلا «only» يعيد Safari (Adaptive Dark Mode) تلوين النهاري على جهاز ليلي.
    expect(document.documentElement.style.colorScheme).toBe('only light');
    expect(t.setThemePref('dark')).toBe('dark');
    expect(t.getThemePref()).toBe('dark');
    t.setThemePref('auto');
    expect(localStorage.getItem(t.THEME_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('ignores a corrupt stored value', async () => {
    localStorage.setItem('ktk_theme', 'sepia');
    const t = await import('../lib/theme');
    expect(t.getThemePref()).toBe('auto');
  });
});
