import { describe, expect, it } from 'vitest';
import { nativeRecordQuery } from '../lib/nativeRecordQuery';

describe('nativeRecordQuery', () => {
  it('keeps digits, Latin letters and dashes up to 32', () => {
    expect(nativeRecordQuery(' INV-0042 ')).toBe('INV-0042');
    expect(nativeRecordQuery('١٢٣٤')).toBe('1234');
    expect(nativeRecordQuery('9'.repeat(32))).toBe('9'.repeat(32));
  });
  it('ignores anything else', () => {
    expect(nativeRecordQuery('')).toBeNull();
    expect(nativeRecordQuery(null)).toBeNull();
    expect(nativeRecordQuery("12'); alert(1)")).toBeNull();
    expect(nativeRecordQuery('فاتورة 12')).toBeNull();
    expect(nativeRecordQuery('9'.repeat(33))).toBeNull();
  });
});
