/*
 * سكربت خارجي محجوب (مانع إعلانات، شبكة تمنعه) يفشل عند كل إقلاع، والحارس يُمسح عند كل إقلاع:
 * فلو عُدّ نسخةً قديمة صارت إعادةُ التحميل حلقةً لا تنتهي. التعافي لحزمنا المبصومة وحدها.
 */
import { expect, test } from 'vitest';
import fs from 'node:fs';

test('a failing script tag reloads the page only for our own hashed assets', () => {
  const source = fs.readFileSync('src/lib/app-update.ts', 'utf8');
  const listener = source.slice(source.indexOf("window.addEventListener('error'"));
  const branch = listener.slice(0, listener.indexOf('looksLikeStaleChunk'));
  expect(branch).toMatch(/if \(isOwnAsset\(/);
  expect(branch.match(/recoverFromStaleChunk\(\)/g)?.length).toBe(1);
  expect(source).toMatch(/origin === window\.location\.origin && parsed\.pathname\.startsWith\('\/assets\/'\)/);
});
