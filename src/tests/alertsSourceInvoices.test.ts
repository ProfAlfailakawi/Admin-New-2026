import { describe, it, expect } from 'vitest';
import { mergeSourceInvoices } from '../lib/alertsSourceInvoices';

// "Not paid yet" reminders waited until the admin app was reopened: the alerts pass read
// only the appData mirror, which the app saves late (and not at all from the background).
// The pass now also reads recently saved invoices from the invoices collection.

type Row = { id: string; era?: string; status: string; isDeleted?: boolean; from?: string };

const keyOf = (row: Row) => (row.id ? `${row.id}${row.era || ''}` : '');
const rankOf = (row: Row) => {
  if (row.isDeleted) return 3;
  if (row.status === 'failed') return 1;
  if (row.status === 'paid' || row.status === 'cancelled') return 2;
  return 0;
};
const merge = (mirror: Row[], source: Row[]) => mergeSourceInvoices(mirror, source, { keyOf, rankOf });

describe('merging recent source invoices into the mirror list', () => {
  it('adds an invoice the mirror has not saved yet', () => {
    const out = merge([{ id: 'INV-1', status: 'pending' }], [{ id: 'INV-2', status: 'pending', from: 'source' }]);
    expect(out.items.map((r) => r.id)).toEqual(['INV-1', 'INV-2']);
    expect(out.added).toBe(1);
    expect(out.upgraded).toBe(0);
  });

  it('keeps the mirror row when both copies say the same thing', () => {
    const mirror = [{ id: 'INV-1', status: 'pending', from: 'mirror' }];
    const out = merge(mirror, [{ id: 'INV-1', status: 'pending', from: 'source' }]);
    expect(out.items).toBe(mirror);
    expect(out.added + out.upgraded).toBe(0);
  });

  it('lets a paid source copy replace a mirror row that still says pending', () => {
    const out = merge(
      [{ id: 'INV-1', status: 'pending', from: 'mirror' }, { id: 'INV-1', status: 'pending', from: 'mirror-dup' }],
      [{ id: 'INV-1', status: 'paid', from: 'source' }],
    );
    expect(out.items).toEqual([{ id: 'INV-1', status: 'paid', from: 'source' }]);
    expect(out.upgraded).toBe(1);
  });

  it('never lets a stale source copy undo a payment the mirror already shows', () => {
    const out = merge([{ id: 'INV-1', status: 'paid' }], [{ id: 'INV-1', status: 'pending' }]);
    expect(out.items).toEqual([{ id: 'INV-1', status: 'paid' }]);
  });

  it('never brings back an invoice the mirror shows deleted', () => {
    const out = merge([{ id: 'INV-1', status: 'pending', isDeleted: true }], [{ id: 'INV-1', status: 'pending' }]);
    expect(out.items).toEqual([{ id: 'INV-1', status: 'pending', isDeleted: true }]);
  });

  it('takes a deletion or a cancellation from the source over a pending mirror row', () => {
    const deleted = merge([{ id: 'INV-1', status: 'pending' }], [{ id: 'INV-1', status: 'pending', isDeleted: true }]);
    expect(deleted.items).toEqual([{ id: 'INV-1', status: 'pending', isDeleted: true }]);
    const cancelled = merge([{ id: 'INV-1', status: 'pending' }], [{ id: 'INV-1', status: 'cancelled' }]);
    expect(cancelled.items).toEqual([{ id: 'INV-1', status: 'cancelled' }]);
  });

  it('lets a payment after a failed attempt replace the failed row', () => {
    const out = merge([{ id: 'INV-1', status: 'failed' }], [{ id: 'INV-1', status: 'paid' }]);
    expect(out.items).toEqual([{ id: 'INV-1', status: 'paid' }]);
  });

  it('treats a reused invoice number from another era as a different invoice', () => {
    const out = merge(
      [{ id: 'INV-7', era: '@202612010900', status: 'paid' }],
      [{ id: 'INV-7', era: '@202612091000', status: 'pending' }],
    );
    expect(out.items).toHaveLength(2);
    expect(out.added).toBe(1);
  });

  it('adds a source invoice once even when it was read twice', () => {
    const out = merge([], [{ id: 'INV-3', status: 'pending' }, { id: 'INV-3', status: 'paid' }, { id: 'INV-3', status: 'pending' }]);
    expect(out.items).toEqual([{ id: 'INV-3', status: 'paid' }]);
    expect(out.added).toBe(1);
  });

  it('ignores source rows without an identity and keeps mirror rows without one', () => {
    const out = merge([{ id: '', status: 'pending', from: 'mirror' }], [{ id: '', status: 'paid', from: 'source' }]);
    expect(out.items).toEqual([{ id: '', status: 'pending', from: 'mirror' }]);
  });
});
