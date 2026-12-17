import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Cold launch from a Home Screen quick action: the page is chosen from the cached session before
// Firebase restores it, so the auth listener must never move the person back to the initial page.
describe('cold launch destination', () => {
  it('session restoration leaves the current page alone', () => {
    const app = readFileSync('src/App.tsx', 'utf8');
    const start = app.indexOf('const unsubscribe = onAuthStateChanged(auth');
    const end = app.indexOf('return unsubscribe;', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(app.slice(start, end)).not.toContain('setCurrentPage(');
  });
});
