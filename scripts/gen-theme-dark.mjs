#!/usr/bin/env node
/**
 * Generates src/design/theme-dark-utilities.css: the «ليلي» remap of the Tailwind colour
 * utilities the panel actually uses. Run after adding new colour classes:
 *
 *   node scripts/gen-theme-dark.mjs
 *
 * Rules (dark appearance only, html[data-theme="dark"]):
 *  - light surfaces (white, slate-50..300, hue-50..200, light arbitrary hex) -> ink surfaces / tints
 *  - dark text (slate-400..950, hue-500..950, dark arbitrary hex) -> light ink / light hue
 *  - light borders -> hairlines
 *  - already-dark surfaces, white text and bright accents (hue-300..700 fills) stay as they are
 * Hand-tuned component overrides live in src/design/theme-dark.css.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(root, 'src');
const OUT = join(SRC, 'design', 'theme-dark-utilities.css');

const NEUTRALS = ['slate', 'gray', 'zinc', 'neutral', 'stone'];
const HUES = ['amber', 'yellow', 'orange', 'red', 'rose', 'pink', 'emerald', 'green', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'lime'];
const VARIANTS = { '': null, 'hover:': ':hover', 'focus:': ':focus', 'group-hover:': 'group', 'sm:': '40rem', 'md:': '48rem', 'lg:': '64rem', 'xl:': '80rem' };

function walk(dir, out = []) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (f === 'tests' || f === 'node_modules') continue;
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(tsx|ts)$/.test(f) && !/\.test\./.test(f)) out.push(p);
  }
  return out;
}

const tokenRe = /(?<![\w-])((?:hover:|focus:|group-hover:|sm:|md:|lg:|xl:)?)(bg|text|border|from|via|to|divide|placeholder)-(white|black|(?:slate|gray|zinc|neutral|stone|amber|yellow|orange|red|rose|pink|emerald|green|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|lime)-(?:50|100|200|300|400|500|600|700|800|900|950)|\[#[0-9a-fA-F]{3,8}\])(\/\d{1,3})?(?![\w-])/g;
const tokens = new Set();
for (const f of walk(SRC)) {
  const s = readFileSync(f, 'utf8');
  for (const m of s.matchAll(tokenRe)) tokens.add(m[0]);
}

// escape every character that is not a plain identifier character (backslash included)
const esc = (cls) => cls.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
const P = ':root[data-theme="dark"] body:not(#_d):not(#_t):not(#_m)';

// palette
const INK = { 950: 'var(--d-ink)', 900: 'var(--d-ink)', 800: 'var(--d-ink)', 700: 'var(--d-ink-2)', 600: 'var(--d-ink-2)', 500: 'var(--d-ink-3)', 400: 'var(--d-ink-4)' };
const SURF = { white: 'var(--d-surface)', 50: 'var(--d-inset)', 100: 'var(--d-raised)', 200: 'var(--d-raised-2)', 300: 'var(--d-raised-3)' };
const BORDER = { white: 'var(--d-line)', 50: 'var(--d-line-soft)', 100: 'var(--d-line-soft)', 200: 'var(--d-line)', 300: 'var(--d-line-strong)' };

function hexLum(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.replace(/./g, (x) => x + x);
  h = h.slice(0, 6);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const withAlpha = (color, alpha) => (alpha == null ? color : `color-mix(in srgb, ${color} ${alpha}%, transparent)`);
const tint = (hue, pct) => `color-mix(in srgb, var(--color-${hue}-500) ${pct}%, transparent)`;

/** value for (kind, colour) or null to leave it alone */
function mapValue(kind, color, alpha) {
  const a = alpha == null ? null : Number(alpha);
  if (color.startsWith('[#')) {
    const hex = color.slice(1, -1);
    const L = hexLum(hex);
    if (kind === 'text') return L < 0.12 ? withAlpha('var(--d-ink)', a) : null;
    if (kind === 'bg' || kind === 'from' || kind === 'via' || kind === 'to') return L > 0.6 ? withAlpha('var(--d-raised)', a) : null;
    if (kind === 'border' || kind === 'divide') return L > 0.6 ? 'var(--d-line)' : null;
    return null;
  }
  if (color === 'black') return null;
  if (color === 'white') {
    if (kind === 'text' || kind === 'placeholder') return null;
    if (kind === 'border' || kind === 'divide') return a != null && a < 50 ? null : BORDER.white;
    // translucent white over dark panels (glass) stays; light surfaces become ink
    if (a != null && a < 50) return null;
    return withAlpha(SURF.white, a);
  }
  const [fam, shadeS] = color.split('-');
  const shade = Number(shadeS);
  const neutral = NEUTRALS.includes(fam);
  if (kind === 'text') {
    if (neutral) return shade >= 400 ? withAlpha(INK[shade], a) : null;
    if (shade >= 600) return withAlpha(`var(--color-${fam}-300)`, a);
    if (shade === 500) return withAlpha(`var(--color-${fam}-400)`, a);
    return null;
  }
  if (kind === 'placeholder') return neutral && shade >= 300 ? 'var(--d-ink-4)' : null;
  if (kind === 'border' || kind === 'divide') {
    if (neutral) return shade <= 300 ? (a != null && a <= 50 ? 'var(--d-line-soft)' : BORDER[shade]) : null;
    if (shade <= 200) return tint(fam, shade === 50 ? 18 : shade === 100 ? 24 : 32);
    if (shade === 300) return tint(fam, 42);
    return null;
  }
  // bg / gradient stops
  if (neutral) return shade <= 300 ? withAlpha(SURF[shade], a) : null;
  if (shade <= 200) {
    const pct = shade === 50 ? 12 : shade === 100 ? 17 : 24;
    return a != null ? tint(fam, Math.max(6, Math.round((pct * a) / 100))) : tint(fam, pct);
  }
  return null;
}

const groups = new Map(); // key: variant|prop|value -> selectors
function add(variant, prop, value, sel) {
  const k = `${variant}\u0000${prop}\u0000${value}`;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(sel);
}

for (const tok of [...tokens].sort()) {
  const m = tok.match(/^((?:hover:|focus:|group-hover:|sm:|md:|lg:|xl:)?)(bg|text|border|from|via|to|divide|placeholder)-(.+?)(?:\/(\d{1,3}))?$/);
  if (!m) continue;
  const [, variant, kind, color, alpha] = m;
  const value = mapValue(kind, color, alpha);
  if (!value) continue;
  const v = VARIANTS[variant];
  let sel = `.${esc(tok)}`;
  if (v === ':hover' || v === ':focus') sel += v;
  else if (v === 'group') sel = `.group:hover ${sel}`;
  const prop = { bg: 'background-color', text: 'color', border: 'border-color', divide: 'border-color', placeholder: 'color' }[kind] || `--tw-gradient-${kind}`;
  if (kind === 'divide') sel += ' > :not(:last-child)';
  if (kind === 'placeholder') sel += '::placeholder';
  // gradient text (bg-clip-text) keeps its light stops
  if (kind === 'from' || kind === 'via' || kind === 'to') sel += ':not(.bg-clip-text)';
  // a light gradient replaces the whole background image on many cards, so the solid
  // colour underneath must match too
  add(v && /rem$/.test(v) ? v : '', prop, value, sel);
}

let css = `/* GENERATED by scripts/gen-theme-dark.mjs — do not edit by hand.
   «ليلي»: Tailwind colour utilities remapped for html[data-theme="dark"].
   Tokens (--d-*) and hand-tuned components: src/design/theme-dark.css.
   Screen only: printing keeps the light invoice. */\n@media screen {\n`;
const byMedia = new Map();
for (const [k, sels] of groups) {
  const [media, prop, value] = k.split('\u0000');
  if (!byMedia.has(media)) byMedia.set(media, []);
  // :is() keeps the file small; pseudo-elements cannot sit inside it
  const plain = sels.filter((s) => !s.includes('::'));
  const pseudo = sels.filter((s) => s.includes('::'));
  const list = [...(plain.length ? [`${P} :is(${plain.join(',')})`] : []), ...pseudo.map((s) => `${P} ${s}`)];
  byMedia.get(media).push(`${list.join(',\n')}{${prop}:${value}!important}`);
}
for (const media of ['', '40rem', '48rem', '64rem', '80rem']) {
  const rules = byMedia.get(media);
  if (!rules) continue;
  css += media ? `@media (min-width:${media}){\n${rules.join('\n')}\n}\n` : `${rules.join('\n')}\n`;
}
css += '}\n';
writeFileSync(OUT, css);
console.log(`theme-dark-utilities.css: ${tokens.size} colour classes scanned, ${[...groups.values()].reduce((n, s) => n + s.length, 0)} remapped`);

// ---------------------------------------------------------------------------
// Part 2: the project's own CSS. Every declaration that paints a light surface,
// dark text or a light border gets a dark twin (same selector, html[data-theme="dark"]),
// keeping gradients' shape and hues. Output: src/design/theme-dark-components.css
// ---------------------------------------------------------------------------
import postcss from 'postcss';

const CSS_SKIP = new Set(['theme-dark.css', 'theme-dark-utilities.css', 'theme-dark-components.css', 'theme-switch.css']);
const cssFiles = [];
(function walkCss(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (f === 'tests' || f === 'node_modules') continue;
    if (statSync(p).isDirectory()) walkCss(p);
    else if (f.endsWith('.css') && !CSS_SKIP.has(f)) cssFiles.push(p);
  }
})(SRC);
cssFiles.sort();

const NAMED = { white: '#ffffff', black: '#000000' };
const colorRe = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\bwhite\b/g;
function parseColor(s) {
  s = NAMED[s] || s;
  if (s[0] === '#') {
    let h = s.slice(1);
    if (h.length === 3 || h.length === 4) h = h.replace(/./g, (x) => x + x);
    if (h.length !== 6 && h.length !== 8) return null;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
  }
  const m = s.match(/rgba?\(([^)]*)\)/);
  if (!m) return null;
  const p = m[1].split(/[\s,/]+/).filter(Boolean);
  if (p.length < 3 || p.some((x) => x.startsWith('var'))) return null;
  const n = p.map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : Number(x)));
  return { r: n[0], g: n[1], b: n[2], a: p.length > 3 ? n[3] : 1 };
}
const lumOf = ({ r, g, b }) => [r, g, b].map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((acc, c, i) => acc + c * [0.2126, 0.7152, 0.0722][i], 0);
function toHsl({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return { h: 0, s: 0, l };
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s, l };
}
const out = (h, s, l, a) => `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${(l * 100).toFixed(1)}%${a < 1 ? ` / ${+a.toFixed(3)}` : ''})`;
// light surface -> ink surface (white -> #141c2b, tinted creams -> warm/hued ink)
function darkSurface(c) {
  const { h, s, l } = toHsl(c);
  if (s < 0.2 || l > 0.985) return `rgba(20, 28, 43, ${c.a})`;
  return out(h, Math.min(s, 0.55) * 0.55, 0.13 + (1 - l) * 0.12, c.a);
}
// dark text -> light text (neutral -> ivory, hued -> light tint of the hue)
function lightText(c) {
  const { h, s } = toHsl(c);
  if (s < 0.18) return `rgba(238, 232, 218, ${c.a})`;
  return out(h, Math.min(s, 0.75), 0.76, c.a);
}
function darkLine(c) {
  const { h, s } = toHsl(c);
  if (s < 0.2) return `rgba(226, 232, 240, ${Math.min(0.16, c.a * 0.16 + 0.03).toFixed(3)})`;
  return out(h, Math.min(s, 0.6) * 0.7, 0.45, Math.min(0.5, c.a * 0.45));
}

function mapValue2(prop, value) {
  let changed = false;
  const bgProp = /^background(-color|-image)?$/.test(prop) || prop === '--tw-gradient-from' || prop === '--tw-gradient-to';
  const textProp = prop === 'color' || prop === '-webkit-text-fill-color' || prop === 'fill' || prop === 'caret-color';
  const lineProp = /^border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?$/.test(prop) || prop === 'outline-color' || prop === 'stroke';
  if (!bgProp && !textProp && !lineProp) return null;
  if (/url\(/.test(value)) return null;
  // dark brand tokens used as text get their light twin (defined in theme-dark.css)
  if (textProp) {
    const tv = value.match(/^var\(--(dna-accent|dna-danger|dna-warn|dna-info|lg-ink|pub-green|pub-danger|pub-gold-ink|color-primary|color-secondary|bp-green)\)$/);
    if (tv) return `var(--${tv[1]}-text)`;
  }
  const v = value.replace(colorRe, (m) => {
    const c = parseColor(m);
    if (!c) return m;
    const L = lumOf(c);
    // light surfaces; vivid mid-light accents (gold dots, bars) stay as they are
    if (bgProp && L > 0.55 && c.a >= 0.35 && (L > 0.72 || toHsl(c).s < 0.5)) { changed = true; return darkSurface(c); }
    if (textProp && L < 0.18 && c.a > 0.3) { changed = true; return lightText(c); }
    if (lineProp && L > 0.55 && c.a >= 0.2) { changed = true; return darkLine(c); }
    return m;
  });
  return changed ? v : null;
}

function darkSelector(sel) {
  return sel.split(/,(?![^()]*\))/).map((s) => {
    s = s.trim();
    if (!s || s.includes('data-theme')) return null;
    if (/^html(?![\w-])/.test(s)) return s.replace(/^html/, 'html[data-theme="dark"]');
    if (/^:root(?![\w-])/.test(s)) return s.replace(/^:root/, ':root[data-theme="dark"]');
    return `:root[data-theme="dark"] ${s}`;
  }).filter(Boolean).join(',\n');
}

let comp = `/* GENERATED by scripts/gen-theme-dark.mjs — do not edit by hand.
   «ليلي»: dark twins of the light surfaces, text and borders in the project's own CSS.
   Screen only: printing keeps the light invoice. */\n@media screen {\n`;
let twins = 0;
for (const file of cssFiles) {
  const rootNode = postcss.parse(readFileSync(file, 'utf8'));
  const outRoot = postcss.root();
  rootNode.walkRules((rule) => {
    if (rule.parent?.type === 'atrule' && /keyframes/.test(rule.parent.name)) return;
    const decls = [];
    rule.each((d) => {
      if (d.type !== 'decl') return;
      const v = mapValue2(d.prop, d.value);
      if (v) decls.push(postcss.decl({ prop: d.prop, value: v, important: true }));
    });
    if (!decls.length) return;
    const sel = darkSelector(rule.selector);
    if (!sel) return;
    const nr = postcss.rule({ selector: sel });
    decls.forEach((d) => nr.append(d));
    // rebuild the @media / @supports chain around it
    let node = nr;
    for (let p = rule.parent; p && p.type === 'atrule'; p = p.parent) {
      if (p.name === 'layer') continue;
      const a = postcss.atRule({ name: p.name, params: p.params });
      a.append(node);
      node = a;
    }
    outRoot.append(node);
    twins++;
  });
  if (outRoot.nodes.length) comp += `/* ${file.slice(SRC.length + 1)} */\n${outRoot.toString()}\n`;
}
comp += '}\n';
writeFileSync(join(SRC, 'design', 'theme-dark-components.css'), comp);
console.log(`theme-dark-components.css: ${twins} rules twinned from ${cssFiles.length} files`);
