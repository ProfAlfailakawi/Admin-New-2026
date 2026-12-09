import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The invoice-entry / checkout page must keep its layout exactly: every phone rule in admin-wow.css
// that changes the page hero, the stack spacing or the segmented control skips it.
const css = readFileSync(resolve(__dirname, '../design/admin-wow.css'), 'utf8');

describe('admin-wow.css leaves the checkout page untouched', () => {
  const targets = [
    '.admin-experience-stack > .admin-page-hero{',
    '.admin-experience-stack{gap:12px',
    '.admin-content-polish .space-y-6 > .w-fit.shadow-inner:first-child{',
    '.admin-content-polish .space-y-6 > .w-fit.shadow-inner:first-child > button{',
  ];
  for (const t of targets) {
    it(`skips .invoice-new-page for ${t}`, () => {
      const i = css.indexOf(t);
      expect(i).toBeGreaterThan(-1);
      const line = css.slice(css.lastIndexOf('\n', i) + 1, i);
      expect(line).toContain(':not(:has(.invoice-new-page))');
    });
  }
});
