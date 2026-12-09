// Recent invoices read straight from the `invoices` collection, merged into the list the
// payment-alerts pass reads from the appData mirror (server.ts: alertsReconcile).
//
// The admin app writes invoices/{id} the moment an invoice is saved, but the mirror is
// saved later, and not at all while the app sits in the background. The owner usually
// jumps to WhatsApp right after creating an invoice, so the "not paid yet" reminders
// waited until the app was opened again. The pass now also reads the invoices saved in
// the last few minutes and lets each one stand in for a missing or staler mirror row.

export interface MergeSourceInvoicesOptions<T> {
  /** The invoice's identity (business id + issue era); "" when it cannot be matched. */
  keyOf: (item: T) => string;
  /** How settled the invoice is (deleted > paid or cancelled > failed > pending): higher wins. */
  rankOf: (item: T) => number;
}

export interface MergeSourceInvoicesResult<T> {
  items: T[];
  /** Source invoices the mirror did not have yet. */
  added: number;
  /** Mirror rows replaced by a more settled source copy. */
  upgraded: number;
}

/**
 * The mirror's rows, plus every source invoice it lacks, with a mirror row replaced only
 * when the source copy is strictly more settled. A source copy never undoes a deletion,
 * a payment or a failure the mirror already shows.
 */
export function mergeSourceInvoices<T>(
  mirror: T[],
  source: T[],
  { keyOf, rankOf }: MergeSourceInvoicesOptions<T>,
): MergeSourceInvoicesResult<T> {
  const mirrorRank = new Map<string, number>();
  for (const item of mirror) {
    const key = keyOf(item);
    if (!key) continue;
    mirrorRank.set(key, Math.max(mirrorRank.get(key) ?? -Infinity, rankOf(item)));
  }

  const winners = new Map<string, { item: T; rank: number }>();
  for (const item of source) {
    const key = keyOf(item);
    if (!key) continue;
    const rank = rankOf(item);
    const inMirror = mirrorRank.get(key);
    if (inMirror !== undefined && rank <= inMirror) continue;
    const current = winners.get(key);
    if (current && current.rank >= rank) continue;
    winners.set(key, { item, rank });
  }

  if (winners.size === 0) return { items: mirror, added: 0, upgraded: 0 };

  let added = 0;
  let upgraded = 0;
  for (const key of winners.keys()) {
    if (mirrorRank.has(key)) upgraded += 1;
    else added += 1;
  }
  const kept = mirror.filter((item) => {
    const key = keyOf(item);
    return !key || !winners.has(key);
  });
  return { items: [...kept, ...Array.from(winners.values(), (w) => w.item)], added, upgraded };
}
