import React, { useRef } from 'react';
import { CalendarDays } from 'lucide-react';

const FORMAT = new Intl.DateTimeFormat('ar-KW-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** "2026-12-11" -> «11 ديسمبر 2026». Empty or unreadable values return ''. */
export function formatDateArabic(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? '' : FORMAT.format(date);
}

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'> & {
  value: string;
  /** Classes of the visible box (surface, border, radius, padding). */
  className?: string;
};

/** The app's date field: an Arabic label in our own box, with the real <input type="date">
 *  laid over it, so the system picker, keyboard entry and screen readers behave as before. */
export const DateField: React.FC<Props> = ({ value, className = '', onClick, ...input }) => {
  const ref = useRef<HTMLInputElement>(null);
  const text = formatDateArabic(value);
  return (
    <span className={`date-field ${className}`} dir="rtl">
      <CalendarDays className="date-field__icon" size={16} aria-hidden="true" />
      <span className="date-field__text" aria-hidden="true">{text || 'اختر التاريخ'}</span>
      <input
        {...input}
        ref={ref}
        type="date"
        lang="en-GB"
        dir="ltr"
        value={value}
        onClick={(e) => {
          onClick?.(e);
          // Desktop browsers open the picker only from their own tiny icon, which is hidden here.
          try { ref.current?.showPicker?.(); } catch { /* not allowed: the native control still works */ }
        }}
      />
    </span>
  );
};
