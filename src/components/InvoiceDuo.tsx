/*
 * The invoice log on iPhone Duo (presentation only; every value comes from the page that renders it):
 *  - «كتاب مفتوح» (open, landscape): the list stays on one side of the fold, the chosen invoice and its
 *    actions open on the other;
 *  - «وضع الوقفة» (half open, fold across): today's deliveries, read from above, stepped through below;
 *  - «ما يضيع مكانك»: after a fold or an unfold the same row is back in view.
 */
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import './invoice-duo.css';

const BOOK_QUERY = '(orientation: landscape) and (min-width: 800px) and (min-height: 521px)';

function readPosture() {
  if (typeof document === 'undefined') return { book: false, stand: false };
  const root = document.documentElement;
  const duo = root.dataset.device === 'duo';
  const stand = duo && root.hasAttribute('data-duo-stand');
  return { stand, book: duo && !stand && !!window.matchMedia?.(BOOK_QUERY).matches };
}

export function useDuoPosture() {
  const [posture, setPosture] = useState(readPosture);
  useEffect(() => {
    const sync = () => setPosture((p) => {
      const next = readPosture();
      return next.book === p.book && next.stand === p.stand ? p : next;
    });
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-device', 'data-duo-stand'] });
    window.addEventListener('resize', sync);
    window.addEventListener('duo-stand', sync);
    sync();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', sync);
      window.removeEventListener('duo-stand', sync);
    };
  }, []);
  return posture;
}

/** Remembers the row at the top of the list and brings it (or the chosen row) back after the window changes. */
export function useKeepPlace(enabled: boolean, selectedId: string | null) {
  useEffect(() => {
    if (!enabled || document.documentElement.dataset.device !== 'duo') return;
    let anchor: string | null = null;
    let width = window.innerWidth;
    let timer = 0;
    const note = () => {
      if (window.innerWidth !== width) return; // the fold itself scrolls: keep what was there before it
      const row = Array.from(document.querySelectorAll<HTMLElement>('[data-invoice-row]'))
        .find((el) => el.getBoundingClientRect().bottom > 80);
      if (row) anchor = row.getBoundingClientRect().top < window.innerHeight ? row.id : null;
    };
    const restore = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        width = window.innerWidth;
        const id = selectedId ? `inv-row-${selectedId}` : anchor;
        if (id) document.getElementById(id)?.scrollIntoView?.({ block: selectedId ? 'nearest' : 'start' });
      }, 350);
    };
    document.addEventListener('scroll', note, { capture: true, passive: true });
    window.addEventListener('resize', restore);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('scroll', note, { capture: true });
      window.removeEventListener('resize', restore);
    };
  }, [enabled, selectedId]);
}

const shellHost = () => document.querySelector('.admin-heritage-shell') ?? document.body;

export function DuoBookPane({ paneKey, title, subtitle, actions, onClose, children }: {
  paneKey: string | null;
  title?: string;
  subtitle?: string;
  actions?: React.ReactNode;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  useEffect(() => {
    if (!paneKey) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [paneKey, onClose]);

  if (!paneKey) return null;
  return createPortal(
    <section className="inv-book" aria-label={title} data-testid="invoice-book" dir="rtl">
      <div className="inv-book__body" key={paneKey}>
        <div className="inv-book__head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="إغلاق التفاصيل"><X size={18} /></button>
        </div>
        {actions && <div className="inv-book__actions">{actions}</div>}
        {children}
      </div>
    </section>,
    shellHost(),
  );
}

export type StandDelivery = {
  id: string;
  customer: string;
  time: string;
  area: string;
  lines: { quantity: number; name: string; note?: string }[];
};

export function DuoStandBoard({ deliveries, startId, onLeave }: {
  deliveries: StandDelivery[];
  startId: string | null;
  onLeave: () => void;
}) {
  const [at, setAt] = useState(() => Math.max(0, deliveries.findIndex((d) => d.id === startId)));
  const index = Math.min(at, deliveries.length - 1);
  const current = deliveries[index];
  if (!current) return null;
  return createPortal(
    <div className="inv-stand" data-testid="invoice-stand" dir="rtl">
      <div className="inv-stand__show" aria-live="polite">
        <p className="inv-stand__when">{current.time || 'بدون وقت'}</p>
        <h2>{current.customer}</h2>
        <p className="inv-stand__where">{[current.area, `#${current.id}`].filter(Boolean).join(' · ')}</p>
        <ul>
          {current.lines.map((line, i) => (
            <li key={i}>
              <b>{line.quantity}×</b> <span>{line.name}</span>
              {line.note && <em>{line.note}</em>}
            </li>
          ))}
        </ul>
      </div>
      <div className="inv-stand__control">
        <p>توصيلات اليوم · {index + 1} من {deliveries.length}</p>
        <div>
          <button type="button" onClick={() => setAt(index - 1)} disabled={index === 0}><ChevronRight size={28} />السابق</button>
          <button type="button" onClick={() => setAt(index + 1)} disabled={index === deliveries.length - 1}>التالي<ChevronLeft size={28} /></button>
        </div>
        <button type="button" className="inv-stand__leave" onClick={onLeave}>العودة للمبيعات</button>
      </div>
    </div>,
    document.body,
  );
}
