import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// A private staff tool: real robots/sitemap/llms files, noindex everywhere, no App Store banner,
// and a real apple-app-site-association that never claims the customers' payment or tracking pages.
const read = (p: string) => readFileSync(p, 'utf8');
const hosting = JSON.parse(read('firebase.json')).hosting;

describe('private hosting', () => {
  it('serves real robots, sitemap and llms files that keep crawlers out', () => {
    expect(read('public/robots.txt')).toBe('User-agent: *\nDisallow: /\n');
    expect(read('public/sitemap.xml')).toContain('<urlset');
    expect(read('public/llms.txt')).toMatch(/^# /);
  });

  it('says noindex in the page, the header and the legal pages, and shows no App Store banner', () => {
    const html = read('index.html');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(html).not.toContain('apple-itunes-app');
    const all = hosting.headers.find((h: any) => h.source === '**').headers;
    const get = (k: string) => all.find((h: any) => h.key === k)?.value;
    expect(get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(get('Strict-Transport-Security')).toMatch(/max-age=\d+/);
    expect(get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(get('Permissions-Policy')).toContain('microphone=(self)');
    for (const p of ['public/privacy-policy.html', 'public/terms.html']) expect(read(p)).toContain('noindex');
  });

  it('has a terms page next to the privacy page, both reachable from the sign-in screen and short addresses', () => {
    expect(read('public/terms.html')).toContain('شروط الاستخدام');
    expect(read('public/terms.html')).not.toContain('مسودة');
    const login = read('src/components/Login.tsx');
    expect(login).toContain('href="/privacy-policy.html"');
    expect(login).toContain('href="/terms.html"');
    expect(hosting.redirects).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: '/privacy', destination: '/privacy-policy.html' }),
      expect.objectContaining({ source: '/terms', destination: '/terms.html' }),
    ]));
  });

  it('ships the association file as JSON and keeps customers\' payment and tracking pages in the browser', () => {
    expect(hosting.ignore).toContain('**/.!(well-known)');
    expect(hosting.ignore).not.toContain('**/.*');
    const aasaHeaders = hosting.headers.find((h: any) => h.source === '/.well-known/apple-app-site-association').headers;
    expect(aasaHeaders).toEqual(expect.arrayContaining([{ key: 'Content-Type', value: 'application/json' }]));
    const rw = hosting.rewrites;
    expect(rw.findIndex((r: any) => r.source === '/apple-app-site-association')).toBeLessThan(rw.findIndex((r: any) => r.source === '**'));
    const aasa = JSON.parse(read('public/.well-known/apple-app-site-association'));
    const d = aasa.applinks.details[0];
    expect(d.appIDs).toEqual(['55V8UB9X3H.com.dralfailakawi.alturath.admin']);
    const excluded = d.components.filter((c: any) => c.exclude).map((c: any) => c['/']);
    for (const p of ['/api/*', '/track*', '/invoice/*', '/success*', '/cancel*', '/failed*', '/error*']) expect(excluded).toContain(p);
    expect(d.components.filter((c: any) => c.exclude && c['?']).map((c: any) => Object.keys(c['?'])[0]).sort()).toEqual(['payment_id', 'result']);
    // Excludes must come before the include: the first matching component wins.
    expect(d.components[d.components.length - 1]).toEqual(expect.objectContaining({ '/': '/' }));
    expect(d.components[d.components.length - 1].exclude).toBeUndefined();
  });
});
