import { normalizeArabicNumerals } from './utils';

/**
 * An invoice number handed in by the Apple shell (Siri, Shortcuts, Spotlight). The same rule as the
 * shell's `AdminLogic.recordQuery`: Arabic-Indic digits read as Western, then only digits, Latin letters
 * and «-», at most 32 characters. Anything else is ignored.
 */
export function nativeRecordQuery(raw: unknown): string | null {
  const q = normalizeArabicNumerals(String(raw ?? '')).trim();
  return /^[A-Za-z0-9-]{1,32}$/.test(q) ? q : null;
}
