import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight, CalendarDays, CalendarRange, Check, ChevronDown, ChevronLeft, EyeOff, Lock, LockOpen, Minus, Plus,
  Receipt, Repeat, Search, Store, Trash2, Undo2, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { AppState, Booth, BoothDay, BoothExpenseRule, BoothLine, ExpenseRecurrence, Product } from '../types';
import {
  BoothSummary, ExpenseOccurrence, RecurringExpense, changeRuleAmount, closeBooth, dayKey, noonOf, reopenBooth, round3,
  ruleAmountOn, ruleOccurrences, summarizeBooth, syncBoothExpenses, syncBoothInvoices,
} from '../lib/booths';
import { recalculateStateBalances } from '../lib/business-logic';
import { normalizeArabic, normalizeArabicNumerals } from '../lib/utils';
import { getSharedProductCategories, normalizeCategoryName } from '../lib/productCategories';
import './booths.css';

interface Props {
  data: AppState;
  setData: React.Dispatch<React.SetStateAction<AppState>>;
}

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const money = (v: number) => (Number(v) || 0).toFixed(3);
const toNumber = (v: string) => {
  const n = parseFloat(normalizeArabicNumerals(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat('ar-KW-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso));
const monthLabel = (iso: string) =>
  new Intl.DateTimeFormat('ar-KW-u-nu-latn', { month: 'long', year: 'numeric' }).format(new Date(iso));
/** مبلغ مختصر للتفصيل: 15 بدل 15.000. */
const short = (v: number) => String(round3(Number(v) || 0));
/** يطبّق المزامنتين معاً: فواتير المعارض ومصاريفها المتكررة. */
const syncBooths = (state: AppState, ids?: string[]) => syncBoothExpenses(syncBoothInvoices(state, ids), ids);

const KINDS: { id: ExpenseRecurrence; label: string; hint: string }[] = [
  { id: 'once', label: 'مرة وحدة', hint: 'ينحسب مرة' },
  { id: 'daily', label: 'يومي', hint: 'لكل يوم فيه دفعة' },
  { id: 'monthly', label: 'شهري', hint: 'مع كل شهر جديد' },
];
const kindLabel = (k: ExpenseRecurrence) => KINDS.find(x => x.id === k)!.label;

/** «15 د.ك × 12 يوم»، ومع تغيّر المبلغ: «15 د.ك × 5 يوم + 18 د.ك × 7 يوم». */
const rateParts = (list: ExpenseOccurrence[], unit: (n: number) => string) => {
  const groups = new Map<number, number>();
  list.forEach(o => groups.set(o.rate, (groups.get(o.rate) || 0) + 1));
  return Array.from(groups.entries()).map(([rate, n]) => `${short(rate)} د.ك × ${n} ${unit(n)}`).join(' + ');
};

/** «يومي: 15 د.ك × 12 يوم = 180 د.ك» */
const breakdown = (r: Pick<RecurringExpense, 'rule' | 'occurrences' | 'count' | 'total'>) => {
  if (r.rule.kind === 'monthly') {
    if (!r.occurrences.length) return `شهري: ${short(ruleAmountOn(r.rule, dayKey(new Date())))} د.ك × 0 شهر = 0 د.ك`;
    return `شهري: ${rateParts(r.occurrences, n => (n === 1 ? 'شهر' : 'شهور'))} = ${short(r.total)} د.ك`;
  }
  const plain = r.occurrences.filter(o => !o.skipped && !o.overridden);
  const edited = r.occurrences.filter(o => !o.skipped && o.overridden);
  const skipped = r.occurrences.length - plain.length - edited.length;
  let text = `يومي: ${plain.length ? rateParts(plain, () => 'يوم') : `${short(ruleAmountOn(r.rule, dayKey(new Date())))} د.ك × 0 يوم`}`;
  if (edited.length) text += ` + ${edited.length === 1 ? 'يوم معدّل' : `${edited.length} أيام معدّلة`} (${short(edited.reduce((a, o) => a + o.amount, 0))} د.ك)`;
  text += ` = ${short(r.total)} د.ك`;
  if (skipped) text += ` · ${skipped === 1 ? 'يوم مستثنى' : `${skipped} أيام مستثناة`}`;
  return text;
};

/* ── Shared pieces ─────────────────────────────────────────────────────── */

const Money: React.FC<{ value: number; className?: string }> = ({ value, className }) => (
  <span className={`bx-money ${className || ''}`}>
    <bdi dir="ltr">{money(value)}</bdi>
    <small>د.ك</small>
  </span>
);

const Sheet: React.FC<{ title: string; hint?: string; onClose: () => void; footer?: React.ReactNode; children: React.ReactNode }> =
  ({ title, hint, onClose, footer, children }) => {
    const close = useRef(onClose);
    close.current = onClose;
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
      window.addEventListener('keydown', onKey);
      const overflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; };
    }, []);
    return createPortal(
      <div className="bx-overlay" dir="rtl" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="bx-sheet" role="dialog" aria-modal="true" aria-label={title}>
          <div className="bx-sheet__head">
            <div>
              <h3>{title}</h3>
              {hint && <p>{hint}</p>}
            </div>
            <button type="button" className="bx-icon" onClick={onClose} aria-label="إغلاق"><X size={18} /></button>
          </div>
          <div className="bx-sheet__body" onScroll={e => { if (e.currentTarget.scrollLeft) e.currentTarget.scrollLeft = 0; }}>{children}</div>
          {footer && <div className="bx-sheet__foot">{footer}</div>}
        </div>
      </div>,
      document.body,
    );
  };

const Stepper: React.FC<{ value: number; max?: number; onChange: (v: number) => void; label: string }> =
  ({ value, max = 100000, onChange, label }) => {
    const set = (v: number) => onChange(Math.max(0, Math.min(max, Math.floor(v))));
    return (
      <div className={`bx-stepper ${value > 0 ? 'is-on' : ''}`}>
        <button type="button" onClick={() => set(value + 1)} aria-label={`زيادة ${label}`}><Plus size={16} /></button>
        <input
          inputMode="numeric"
          aria-label={label}
          value={value || ''}
          placeholder="0"
          onFocus={e => e.target.select()}
          onChange={e => set(toNumber(e.target.value))}
        />
        <button type="button" onClick={() => set(value - 1)} aria-label={`إنقاص ${label}`} disabled={value <= 0}><Minus size={16} /></button>
      </div>
    );
  };

const PriceField: React.FC<{ label: string; value: number; onChange: (v: number) => void }> = ({ label, value, onChange }) => {
  const [text, setText] = useState(value ? String(value) : '');
  return (
    <label className="bx-price">
      <span>{label}</span>
      <input
        inputMode="decimal"
        value={text}
        placeholder="0.000"
        onFocus={e => e.target.select()}
        onChange={e => {
          const t = normalizeArabicNumerals(e.target.value).replace(/[^0-9.]/g, '');
          setText(t);
          onChange(toNumber(t));
        }}
      />
    </label>
  );
};

/* ── Day sheet (دفعة) ──────────────────────────────────────────────────── */

const DaySheet: React.FC<{
  booth: Booth;
  products: Product[];
  data: AppState;
  dayId: string | null;
  onClose: () => void;
  onSave: (day: BoothDay) => void;
  onDelete: (dayId: string) => void;
}> = ({ booth, products, data, dayId, onClose, onSave, onDelete }) => {
  const existing = booth.days.find(d => d.id === dayId) || null;
  const [date, setDate] = useState(dayKey(existing?.date || new Date()));
  const [search, setSearch] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [openCategory, setOpenCategory] = useState<string | null>(null);

  // الباقي المنتقل من الأيام السابقة لهذا اليوم.
  const carried = useMemo(() => {
    const before = {
      ...booth,
      days: booth.days.filter(d => d.id !== existing?.id && dayKey(d.date) < date),
    };
    return summarizeBooth(before).carry;
  }, [booth, existing?.id, date]);

  // آخر سعر استُخدم لكل صنف في هذا المعرض.
  const lastPrices = useMemo(() => {
    const map = new Map<string, number>();
    summarizeBooth(booth).days.forEach(d => d.lines.forEach(l => map.set(l.productId, l.price)));
    return map;
  }, [booth]);

  const [lines, setLines] = useState<Record<string, BoothLine>>(() =>
    Object.fromEntries((existing?.lines || []).map(l => [l.productId, { ...l }])));

  const lineFor = (id: string): BoothLine => {
    if (lines[id]) return lines[id];
    const product = products.find(p => p.id === id);
    const c = carried[id];
    return {
      productId: id,
      name: product?.name || c?.name || 'صنف',
      taken: 0,
      price: c?.price ?? lastPrices.get(id) ?? Number(product?.price || 0),
      cost: c?.cost ?? Number(product?.cost || 0),
      kept: 0,
      spoiled: 0,
    };
  };
  const patch = (id: string, change: Partial<BoothLine>) =>
    setLines(prev => ({ ...prev, [id]: { ...lineFor(id), ...change } }));

  const q = normalizeArabic(search);
  const [initialOrder] = useState(() => new Set(Object.keys(lines)));
  // كل الأصناف حتى المخفية عن الزبائن، مثل الفاتورة الجديدة.
  const rows = useMemo(() => {
    const ids = new Set<string>([...Object.keys(carried), ...initialOrder]);
    products.forEach(p => ids.add(p.id));
    return Array.from(ids)
      .map(id => {
        const product = products.find(p => p.id === id);
        return {
          id,
          name: product?.name || carried[id]?.name || lines[id]?.name || 'صنف',
          category: normalizeCategoryName(product?.category),
          hidden: product?.isActive === false,
          pinned: initialOrder.has(id) || !!carried[id],
        };
      })
      .filter(r => !q || normalizeArabic(r.name).includes(q) || normalizeArabic(r.category).includes(q))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [products, carried, initialOrder, q]); // eslint-disable-line

  // المسجّل من قبل والباقي من أمس يبقى ظاهراً فوق، والبقية داخل تصنيفاتها.
  const pinned = rows.filter(r => r.pinned);
  const groups = getSharedProductCategories(data, products)
    .map(category => ({ category, items: rows.filter(r => !r.pinned && r.category === category) }))
    .filter(g => g.items.length > 0);

  const chosen = Array.from(new Set([...Object.keys(lines), ...Object.keys(carried)]))
    .map(lineFor)
    .filter(l => l.taken > 0 || (carried[l.productId]?.qty || 0) > 0);
  const totals = chosen.reduce((a, l) => {
    const available = l.taken + (carried[l.productId]?.qty || 0);
    const spoiled = Math.min(l.spoiled, available);
    const sold = available - spoiled - Math.min(l.kept, available - spoiled);
    return { sold: a.sold + sold, revenue: a.revenue + sold * l.price, profit: a.profit + sold * (l.price - l.cost) - spoiled * l.cost };
  }, { sold: 0, revenue: 0, profit: 0 });

  const save = () => {
    if (!chosen.length) { toast.error('اختر صنفاً واحداً على الأقل'); return; }
    const clash = booth.days.find(d => !d.isDeleted && d.id !== existing?.id && dayKey(d.date) === date);
    if (clash) { toast.error('هذا اليوم مسجّل من قبل', { description: 'افتحه من قائمة الأيام وعدّله.' }); return; }
    onSave({ id: existing?.id || `${booth.id}-${uid()}`, date: noonOf(date), lines: chosen });
  };

  const renderRow = (row: (typeof rows)[number]) => {
          const line = lineFor(row.id);
          const carriedIn = carried[row.id]?.qty || 0;
          const available = line.taken + carriedIn;
          const open = available > 0;
          return (
            <li key={row.id} className={open ? 'is-on' : ''}>
              <div className="bx-pick__top">
                <div className="bx-pick__name">
                  <strong>{row.name}{row.hidden && <i className="bx-hidden"><EyeOff size={11} aria-hidden="true" />مخفي</i>}</strong>
                  <span>
                    بيع <bdi dir="ltr">{money(line.price)}</bdi> · تكلفة <bdi dir="ltr">{money(line.cost)}</bdi>
                    {carriedIn > 0 && <em>+{carriedIn} من أمس</em>}
                  </span>
                </div>
                <Stepper label={`الكمية من ${row.name}`} value={line.taken} onChange={v => patch(row.id, { taken: v })} />
              </div>
              {open && (
                <div className="bx-pick__more">
                  <PriceField label="سعر المعرض" value={line.price} onChange={v => patch(row.id, { price: v })} />
                  <PriceField label="التكلفة" value={line.cost} onChange={v => patch(row.id, { cost: v })} />
                  <div className="bx-left">
                    <span>باقي ينفع بكرة</span>
                    <Stepper label={`باقي صالح من ${row.name}`} value={line.kept} max={available - line.spoiled} onChange={v => patch(row.id, { kept: v })} />
                  </div>
                  <div className="bx-left bx-left--bad">
                    <span>تالف</span>
                    <Stepper label={`تالف من ${row.name}`} value={line.spoiled} max={available - line.kept} onChange={v => patch(row.id, { spoiled: v })} />
                  </div>
                </div>
              )}
            </li>
          );
  };

  return (
    <Sheet
      title={existing ? 'تعديل اليوم' : 'دفعة جديدة'}
      hint="اكتب ما أخذته. آخر اليوم سجّل الباقي إن وُجد."
      onClose={onClose}
      footer={
        <>
          <div className="bx-foot-total">
            <span>الإجمالي · {totals.sold} قطعة</span>
            <Money value={round3(totals.revenue)} className="is-gain" />
            <span className="bx-foot-profit">الربح <bdi dir="ltr" className={totals.profit < 0 ? 'is-loss' : ''}>{money(round3(totals.profit))}</bdi> د.ك</span>
          </div>
          <button type="button" className="bx-btn bx-btn--primary" onClick={save}><Check size={18} />حفظ</button>
        </>
      }
    >
      <div className="bx-toolbar">
        <label className="bx-field bx-field--date">
          <span>اليوم</span>
          <input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} />
        </label>
        <label className="bx-search">
          <Search size={16} />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="ابحث عن صنف" aria-label="ابحث عن صنف" />
        </label>
      </div>

      {!rows.length && <p className="bx-muted bx-center">لا توجد أصناف. أضف أصنافك من صفحة «المنتجات» أولاً.</p>}

      {q ? (
        <ul className="bx-picks">{rows.map(renderRow)}</ul>
      ) : (
        <>
          {pinned.length > 0 && <ul className="bx-picks">{pinned.map(renderRow)}</ul>}
          {groups.map(group => {
            const isOpen = openCategory === group.category;
            const picked = group.items.filter(r => (lines[r.id]?.taken || 0) > 0).length;
            return (
              <section key={group.category} className={`bx-cat ${isOpen ? 'is-open' : ''}`}>
                <button type="button" className="bx-cat__head" aria-expanded={isOpen} onClick={() => setOpenCategory(isOpen ? null : group.category)}>
                  <span><strong>{group.category}</strong><small>{group.items.length} منتج</small></span>
                  {picked > 0 && <b>{picked} مختار</b>}
                  <ChevronDown size={18} aria-hidden="true" />
                </button>
                {isOpen && <ul className="bx-picks">{group.items.map(renderRow)}</ul>}
              </section>
            );
          })}
        </>
      )}

      {existing && (
        <button
          type="button"
          className="bx-btn bx-btn--danger-ghost"
          onClick={() => (confirmDelete ? onDelete(existing.id) : setConfirmDelete(true))}
        >
          <Trash2 size={16} />{confirmDelete ? 'اضغط مرة ثانية للحذف' : 'حذف هذا اليوم'}
        </button>
      )}
    </Sheet>
  );
};

/* ── Expense sheet ─────────────────────────────────────────────────────── */

const QUICK_EXPENSES: { label: string; kind: ExpenseRecurrence }[] = [
  { label: 'إيجار البوث', kind: 'monthly' },
  { label: 'عمالة', kind: 'daily' },
  { label: 'تغليف', kind: 'once' },
  { label: 'توصيل', kind: 'once' },
  { label: 'ديكور', kind: 'once' },
];

const KindPicker: React.FC<{ value: ExpenseRecurrence; onChange: (k: ExpenseRecurrence) => void }> = ({ value, onChange }) => (
  <div className="bx-kinds" role="radiogroup" aria-label="نوع المصروف">
    {KINDS.map(k => (
      <button
        type="button"
        key={k.id}
        role="radio"
        aria-checked={value === k.id}
        className={value === k.id ? 'is-on' : ''}
        onClick={() => onChange(k.id)}
      >
        <strong>{k.label}</strong>
        <small>{k.hint}</small>
      </button>
    ))}
  </div>
);

const ExpenseSheet: React.FC<{
  booth: Booth;
  onClose: () => void;
  onSave: (description: string, amount: number, kind: ExpenseRecurrence) => void;
}> = ({ booth, onClose, onSave }) => {
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<ExpenseRecurrence>('once');
  const [kindTouched, setKindTouched] = useState(false);
  const value = toNumber(amount);

  // معاينة بالدالة نفسها التي تحسب المجاميع والتقارير.
  const preview = useMemo(() => {
    if (kind === 'once') return null;
    const rule: BoothExpenseRule = { id: 'preview', description, kind, amount: value, createdAt: '' };
    const occurrences = ruleOccurrences(booth, rule);
    const charged = occurrences.filter(o => !o.skipped);
    return { rule, occurrences, count: charged.length, total: round3(charged.reduce((a, o) => a + o.amount, 0)) };
  }, [booth, kind, value, description]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim() || value <= 0) { toast.error('اكتب البيان والمبلغ'); return; }
    onSave(description.trim(), value, kind);
  };
  return (
    <Sheet title="مصروف على المعرض" hint="ينحفظ في المصروفات وينخصم من ربح هذا المعرض." onClose={onClose}>
      <form onSubmit={submit} className="bx-form">
        <div className="bx-field">
          <span>نوع المصروف</span>
          <KindPicker value={kind} onChange={k => { setKind(k); setKindTouched(true); }} />
        </div>
        <div className="bx-chips">
          {QUICK_EXPENSES.map(x => (
            <button
              type="button"
              key={x.label}
              className={description === x.label ? 'is-on' : ''}
              onClick={() => { setDescription(x.label); if (!kindTouched) setKind(x.kind); }}
            >{x.label}</button>
          ))}
        </div>
        <label className="bx-field">
          <span>البيان</span>
          <input value={description} onChange={e => setDescription(e.target.value)} placeholder="مثلاً: إيجار البوث" />
        </label>
        <label className="bx-field bx-field--amount">
          <span>{kind === 'daily' ? 'مبلغ اليوم (د.ك)' : kind === 'monthly' ? 'مبلغ الشهر (د.ك)' : 'المبلغ (د.ك)'}</span>
          <input inputMode="decimal" value={amount} placeholder="0.000" onChange={e => setAmount(normalizeArabicNumerals(e.target.value).replace(/[^0-9.]/g, ''))} />
        </label>
        {preview && (
          <div className="bx-calc" aria-live="polite">
            {kind === 'daily' ? <Repeat size={16} /> : <CalendarRange size={16} />}
            <div>
              <strong>{value > 0 ? breakdown(preview) : kind === 'daily' ? 'ينضرب في عدد الأيام اللي فيها دفعة' : 'ينحسب مرة مع كل شهر جديد'}</strong>
              <span>
                {kind === 'daily'
                  ? 'تقدر تعدّل مبلغ يوم معيّن أو تستثنيه بعد الإضافة. يتوقف عند تسكير المعرض.'
                  : 'يبدأ من شهر الافتتاح ويتوقف عند تسكير المعرض.'}
              </span>
            </div>
          </div>
        )}
        <button type="submit" className="bx-btn bx-btn--primary bx-btn--wide"><Check size={18} />إضافة المصروف</button>
      </form>
    </Sheet>
  );
};

/* ── Recurring expense sheet: تعديل يوم معيّن أو استثناؤه ─────────────── */

const RuleSheet: React.FC<{
  booth: Booth;
  item: RecurringExpense;
  onClose: () => void;
  onSave: (rule: BoothExpenseRule) => void;
  onDelete: (ruleId: string) => void;
}> = ({ booth, item, onClose, onSave, onDelete }) => {
  const today = dayKey(new Date());
  // المبلغ الحالي. تغييره يسري من اليوم وما بعده فقط؛ ما مضى يبقى بسعره.
  const [base, setBase] = useState(() => ruleAmountOn(item.rule, today));
  const [amounts, setAmounts] = useState<Record<string, number>>(() => ({ ...(item.rule.dayAmounts || {}) }));
  const [skip, setSkip] = useState<Set<string>>(() => new Set(item.rule.skipDays || []));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const daily = item.rule.kind === 'daily';

  const draft: BoothExpenseRule = useMemo(() => {
    const priced = changeRuleAmount(item.rule, base, today);
    return {
      ...priced,
      dayAmounts: Object.fromEntries(Object.entries(amounts).filter(([key, v]) => round3(v) !== ruleAmountOn(priced, key))),
      skipDays: Array.from(skip).sort(),
    };
  }, [item.rule, base, today, amounts, skip]);
  const live = useMemo(() => {
    const occurrences = ruleOccurrences(booth, draft);
    const charged = occurrences.filter(o => !o.skipped);
    return { rule: draft, occurrences, count: charged.length, total: round3(charged.reduce((a, o) => a + o.amount, 0)) };
  }, [booth, draft]);

  const toggle = (key: string) => setSkip(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  return (
    <Sheet
      title={item.rule.description}
      hint={`${kindLabel(item.rule.kind)} · ${breakdown(live)}`}
      onClose={onClose}
      footer={
        <>
          <div className="bx-foot-total">
            <span>المجموع</span>
            <Money value={live.total} />
          </div>
          <button type="button" className="bx-btn bx-btn--primary" onClick={() => base > 0 ? onSave(draft) : toast.error('اكتب المبلغ')}><Check size={18} />حفظ</button>
        </>
      }
    >
      <div className="bx-field">
        <PriceField label={daily ? 'مبلغ اليوم' : 'مبلغ الشهر'} value={base} onChange={setBase} />
        <span className="bx-note">تغيير المبلغ يسري من اليوم وما بعده. الأيام والشهور اللي فاتت تبقى بسعرها.</span>
      </div>

      {!live.occurrences.length && (
        <p className="bx-muted bx-center">{daily ? 'ما في أيام دفعات للحين. ينحسب أول ما تسجّل دفعة.' : 'ما بدأ أي شهر للحين.'}</p>
      )}
      <ul className="bx-occ">
        {live.occurrences.map(o => (
          <li key={o.key} className={o.skipped ? 'is-off' : o.overridden ? 'is-edited' : ''}>
            <span className="bx-occ__when">
              <strong>{daily ? dayLabel(o.date) : monthLabel(o.date)}</strong>
              {o.skipped ? <em>مستثنى</em> : o.overridden ? <em>معدّل</em> : null}
            </span>
            {daily ? (
              <>
                {!o.skipped && (
                  <PriceField
                    key={`${o.key}-${base}`}
                    label="المبلغ"
                    value={o.amount}
                    onChange={v => setAmounts(prev => ({ ...prev, [o.key]: v }))}
                  />
                )}
                <button
                  type="button"
                  className="bx-occ__skip"
                  onClick={() => toggle(o.key)}
                  aria-label={o.skipped ? `احسب ${dayLabel(o.date)}` : `استثنِ ${dayLabel(o.date)}`}
                >
                  {o.skipped ? <><Undo2 size={15} />احسبه</> : <><X size={15} />استثناء</>}
                </button>
              </>
            ) : (
              <Money value={o.amount} />
            )}
          </li>
        ))}
      </ul>

      <button
        type="button"
        className="bx-btn bx-btn--danger-ghost"
        onClick={() => (confirmDelete ? onDelete(item.rule.id) : setConfirmDelete(true))}
      >
        <Trash2 size={16} />{confirmDelete ? 'اضغط مرة ثانية للحذف' : 'حذف هذا المصروف'}
      </button>
    </Sheet>
  );
};

/* ── Profit receipt ────────────────────────────────────────────────────── */

const ProfitCard: React.FC<{ booth: Booth; summary: BoothSummary }> = ({ booth, summary }) => (
  <section className="bx-hero">
    <div className="bx-hero__main">
      <span className={`bx-status ${booth.status === 'open' ? 'is-open' : ''}`}>{booth.status === 'open' ? 'مفتوح' : 'مسكّر'}</span>
      <h2>{booth.name}</h2>
      <p>صافي الربح</p>
      <Money value={summary.profit} className={`bx-hero__profit ${summary.profit < 0 ? 'is-loss' : ''}`} />
      <span className="bx-hero__sub">
        {summary.sold} قطعة مباعة · {summary.days.length} {summary.days.length === 1 ? 'يوم' : 'أيام'}
        {summary.carryQty > 0 && ` · ${summary.carryQty} باقي لبكرة`}
      </span>
    </div>
    <dl className="bx-hero__lines">
      <div><dt>المبيعات</dt><dd><Money value={summary.revenue} /></dd></div>
      <div><dt>تكلفة المباع</dt><dd><Money value={-summary.cost || 0} /></dd></div>
      <div><dt>التالف{summary.spoiled > 0 ? ` (${summary.spoiled})` : ''}</dt><dd><Money value={-summary.spoiledCost || 0} /></dd></div>
      <div><dt>المصاريف</dt><dd><Money value={-summary.expensesTotal || 0} /></dd></div>
    </dl>
  </section>
);

/* ── Page ──────────────────────────────────────────────────────────────── */

type Modal = { kind: 'new' } | { kind: 'day'; dayId: string | null } | { kind: 'expense' } | { kind: 'rule'; ruleId: string }
  | { kind: 'close' } | { kind: 'delete' } | null;

const BoothsPage: React.FC<Props> = ({ data, setData }) => {
  const [openId, setOpenId] = useState<string | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const [name, setName] = useState('');

  const booths = (data.booths || []).filter(b => !b.isDeleted);
  const summaries = useMemo(
    () => new Map(booths.map(b => [b.id, summarizeBooth(b, data.expenses)])),
    [data.booths, data.expenses], // eslint-disable-line
  );
  const booth = booths.find(b => b.id === openId) || null;
  const summary = booth ? summaries.get(booth.id)! : null;

  // يصلّح أي فاتورة معرض لم تُحفظ (انقطاع، استيراد)، ويضيف استحقاق الشهر الجديد للمصاريف الشهرية.
  // لا يغيّر شيئاً إن كان كل شيء مطابقاً.
  useEffect(() => {
    if (syncBooths(data) === data) return;
    setData(prev => {
      const next = syncBooths(prev);
      return next === prev ? prev : recalculateStateBalances(next);
    });
  }, [data.booths]); // eslint-disable-line

  useEffect(() => { window.scrollTo({ top: 0 }); }, [openId]);

  const commit = (id: string, change: (b: Booth) => Booth) => {
    setData(prev => {
      const next = {
        ...prev,
        booths: (prev.booths || []).map(b => (b.id === id ? { ...change(b), updatedAt: new Date().toISOString() } : b)),
      };
      return recalculateStateBalances(syncBooths(next, [id]));
    });
  };

  const createBooth = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { toast.error('اكتب اسم المعرض'); return; }
    const now = new Date().toISOString();
    const fresh: Booth = { id: `B${uid()}`, name: name.trim(), status: 'open', days: [], createdAt: now, updatedAt: now };
    setData(prev => ({ ...prev, booths: [...(prev.booths || []), fresh] }));
    setName('');
    setModal(null);
    setOpenId(fresh.id);
  };

  const saveDay = (day: BoothDay) => {
    commit(booth!.id, b => ({
      ...b,
      days: b.days.some(d => d.id === day.id) ? b.days.map(d => (d.id === day.id ? day : d)) : [...b.days, day],
    }));
    setModal(null);
    toast.success('تم الحفظ');
  };

  const deleteDay = (dayId: string) => {
    commit(booth!.id, b => ({ ...b, days: b.days.map(d => (d.id === dayId ? { ...d, isDeleted: true } : d)) }));
    setModal(null);
  };

  const addExpense = (description: string, amount: number, kind: ExpenseRecurrence) => {
    const now = new Date().toISOString();
    if (kind !== 'once') {
      const rule: BoothExpenseRule = { id: `R${uid()}`, description, kind, amount, paymentMethod: 'KNet', createdAt: now };
      commit(booth!.id, b => ({ ...b, expenseRules: [...(b.expenseRules || []), rule] }));
      setModal(null);
      toast.success('انضاف المصروف', { description: kind === 'daily' ? 'ينحسب مع كل يوم فيه دفعة.' : 'ينحسب مع كل شهر جديد.' });
      return;
    }
    setData(prev => recalculateStateBalances({
      ...prev,
      expenses: [...prev.expenses, {
        id: `EXP-${Date.now()}-${uid()}`,
        description: `${description} · ${booth!.name}`,
        category: 'معارض',
        amount,
        paymentMethod: 'KNet' as const,
        date: now, createdAt: now, updatedAt: now,
        boothId: booth!.id,
      }],
    }));
    setModal(null);
    toast.success('انضاف المصروف');
  };

  const saveRule = (rule: BoothExpenseRule) => {
    commit(booth!.id, b => ({
      ...b,
      expenseRules: (b.expenseRules || []).map(r => (r.id === rule.id ? { ...rule, updatedAt: new Date().toISOString() } : r)),
    }));
    setModal(null);
    toast.success('تم الحفظ');
  };

  const deleteRule = (ruleId: string) => {
    commit(booth!.id, b => ({ ...b, expenseRules: (b.expenseRules || []).filter(r => r.id !== ruleId) }));
    setModal(null);
  };

  const removeExpense = (id: string) =>
    setData(prev => recalculateStateBalances({ ...prev, expenses: prev.expenses.filter(e => e.id !== id) }));

  const finish = (leftover: 'spoiled' | 'sold') => {
    commit(booth!.id, b => closeBooth(b, leftover));
    setModal(null);
    toast.success('تسكّر المعرض');
  };

  const removeBooth = () => {
    const id = booth!.id;
    setData(prev => {
      const next = {
        ...prev,
        booths: (prev.booths || []).map(b => (b.id === id ? { ...b, isDeleted: true, updatedAt: new Date().toISOString() } : b)),
        expenses: prev.expenses.filter(e => e.boothId !== id),
      };
      return recalculateStateBalances(syncBooths(next, [id]));
    });
    setModal(null);
    setOpenId(null);
  };

  const openToday = () => {
    const today = booth!.days.find(d => !d.isDeleted && dayKey(d.date) === dayKey(new Date()));
    setModal({ kind: 'day', dayId: today?.id || null });
  };

  /* ── Detail ── */
  if (booth && summary) {
    const closed = booth.status === 'closed';
    const best = Math.max(1, ...summary.products.map(p => p.sold));
    return (
      <div className="bx" dir="rtl">
        <button type="button" className="bx-back" onClick={() => setOpenId(null)}><ArrowRight size={16} />كل المعارض</button>
        <ProfitCard booth={booth} summary={summary} />

        <div className="bx-actions">
          {!closed && <button type="button" className="bx-btn bx-btn--primary" onClick={openToday}><Plus size={18} />دفعة اليوم</button>}
          <button type="button" className="bx-btn" onClick={() => setModal({ kind: 'expense' })}><Receipt size={17} />مصروف</button>
          {closed
            ? <button type="button" className="bx-btn" onClick={() => commit(booth.id, b => reopenBooth(b))}><LockOpen size={17} />فتح من جديد</button>
            : <button type="button" className="bx-btn bx-btn--gold" onClick={() => setModal({ kind: 'close' })}><Lock size={17} />سكّر المعرض</button>}
        </div>

        <div className="bx-columns">
          <section className="bx-panel">
            <div className="bx-panel__head"><h3>الأيام</h3>{!closed && <button type="button" className="bx-link" onClick={() => setModal({ kind: 'day', dayId: null })}>يوم آخر</button>}</div>
            {!summary.days.length && <p className="bx-muted">سجّل أول دفعة لما تودّي الأكل.</p>}
            <ul className="bx-days">
              {[...summary.days].reverse().map(d => (
                <li key={d.day.id}>
                  <button type="button" onClick={() => setModal({ kind: 'day', dayId: d.day.id })}>
                    <span className="bx-days__head">
                      <strong><CalendarDays size={15} />{dayLabel(d.day.date)}</strong>
                      <Money value={d.revenue} />
                    </span>
                    <span className="bx-tags">
                      {d.lines.map(l => (
                        <i key={l.productId}>
                          {l.name} <b>{l.sold}</b>
                          {l.kept > 0 && <u>باقي {l.kept}</u>}
                          {l.spoiled > 0 && <s>تالف {l.spoiled}</s>}
                        </i>
                      ))}
                    </span>
                    <ChevronLeft size={16} className="bx-days__go" />
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <div className="bx-stack">
            {!!summary.products.length && (
              <section className="bx-panel">
                <div className="bx-panel__head"><h3>الأكثر مبيعاً</h3></div>
                <ul className="bx-bars">
                  {summary.products.map(p => (
                    <li key={p.productId}>
                      <span><strong>{p.name}</strong><em>{p.sold} · ربح <bdi dir="ltr">{money(p.profit)}</bdi></em></span>
                      <i><b style={{ width: `${(p.sold / best) * 100}%` }} /></i>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="bx-panel">
              <div className="bx-panel__head"><h3>المصاريف</h3><Money value={summary.expensesTotal} /></div>
              {!summary.expenses.length && !summary.recurring.length && <p className="bx-muted">لا يوجد مصاريف بعد.</p>}
              {!!summary.recurring.length && (
                <ul className="bx-recur">
                  {summary.recurring.map(r => (
                    <li key={r.rule.id}>
                      <button type="button" onClick={() => setModal({ kind: 'rule', ruleId: r.rule.id })}>
                        <span className="bx-recur__top">
                          <strong>{r.rule.description}</strong>
                          <i className={`bx-kind bx-kind--${r.rule.kind}`}>{kindLabel(r.rule.kind)}</i>
                          <Money value={r.total} />
                        </span>
                        <span className="bx-recur__calc">{breakdown(r)}</span>
                        <ChevronLeft size={16} className="bx-days__go" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <ul className="bx-rows">
                {summary.expenses.map(e => (
                  <li key={e.id}>
                    <span>{e.description.replace(` · ${booth.name}`, '')}</span>
                    <i className="bx-kind">{kindLabel('once')}</i>
                    <Money value={Math.abs(Number(e.amount) || 0)} />
                    <button type="button" className="bx-icon" onClick={() => removeExpense(e.id)} aria-label={`حذف ${e.description}`}><Trash2 size={15} /></button>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>

        <button type="button" className="bx-btn bx-btn--danger-ghost" onClick={() => setModal({ kind: 'delete' })}><Trash2 size={16} />حذف المعرض</button>

        {modal?.kind === 'day' && (
          <DaySheet key={modal.dayId || 'new'} booth={booth} products={data.products || []} data={data} dayId={modal.dayId} onClose={() => setModal(null)} onSave={saveDay} onDelete={deleteDay} />
        )}
        {modal?.kind === 'expense' && <ExpenseSheet booth={booth} onClose={() => setModal(null)} onSave={addExpense} />}
        {modal?.kind === 'rule' && (() => {
          const item = summary.recurring.find(r => r.rule.id === modal.ruleId);
          return item ? <RuleSheet booth={booth} item={item} onClose={() => setModal(null)} onSave={saveRule} onDelete={deleteRule} /> : null;
        })()}
        {modal?.kind === 'close' && (
          <Sheet title="تسكير المعرض" hint="تقدر تفتحه من جديد لو نسيت شيئاً." onClose={() => setModal(null)}>
            <div className="bx-confirm">
              <Money value={summary.profit} className={`bx-confirm__profit ${summary.profit < 0 ? 'is-loss' : 'is-gain'}`} />
              <span className="bx-muted">صافي الربح الآن</span>
              {summary.carryQty > 0 ? (
                <>
                  <p>باقي {summary.carryQty} قطعة ما استُخدمت. شنو صار فيها؟</p>
                  <button type="button" className="bx-btn bx-btn--gold bx-btn--wide" onClick={() => finish('spoiled')}>تلفت</button>
                  <button type="button" className="bx-btn bx-btn--wide" onClick={() => finish('sold')}>انباعت</button>
                </>
              ) : (
                <button type="button" className="bx-btn bx-btn--gold bx-btn--wide" onClick={() => finish('spoiled')}><Lock size={17} />سكّر المعرض</button>
              )}
            </div>
          </Sheet>
        )}
        {modal?.kind === 'delete' && (
          <Sheet title={`حذف «${booth.name}»؟`} hint="تنحذف أيامه وفواتيره ومصاريفه من الحسابات." onClose={() => setModal(null)}>
            <div className="bx-confirm">
              <button type="button" className="bx-btn bx-btn--danger bx-btn--wide" onClick={removeBooth}><Trash2 size={17} />نعم، احذف</button>
              <button type="button" className="bx-btn bx-btn--wide" onClick={() => setModal(null)}>تراجع</button>
            </div>
          </Sheet>
        )}
      </div>
    );
  }

  /* ── List ── */
  const sorted = [...booths].sort((a, b) =>
    Number(a.status === 'closed') - Number(b.status === 'closed') || b.createdAt.localeCompare(a.createdAt));
  const all = Array.from(summaries.values());
  const totalProfit = round3(all.reduce((a, s) => a + s.profit, 0));
  const totalRevenue = round3(all.reduce((a, s) => a + s.revenue, 0));
  const scale = Math.max(1, ...all.map(s => Math.abs(s.profit)));

  return (
    <div className="bx" dir="rtl">
      <section className="bx-hero bx-hero--list">
        <div className="bx-hero__main">
          <h2>المعارض والبوثات</h2>
          <p>صافي ربح كل المعارض</p>
          <Money value={totalProfit} className={`bx-hero__profit ${totalProfit < 0 ? 'is-loss' : ''}`} />
          <span className="bx-hero__sub">
            مبيعات <bdi dir="ltr">{money(totalRevenue)}</bdi> د.ك · {booths.filter(b => b.status === 'open').length} مفتوح من {booths.length}
          </span>
        </div>
        <button type="button" className="bx-btn bx-btn--gold bx-hero__new" onClick={() => setModal({ kind: 'new' })}><Plus size={18} />معرض جديد</button>
      </section>

      {!sorted.length ? (
        <section className="bx-empty">
          <span><Store size={30} /></span>
          <h3>أول معرض لكم</h3>
          <ol>
            <li><b>1</b>اكتب اسم المعرض</li>
            <li><b>2</b>سجّل ما تأخذه كل يوم، والمصاريف</li>
            <li><b>3</b>سكّره واعرف ربحك الصافي</li>
          </ol>
          <button type="button" className="bx-btn bx-btn--primary" onClick={() => setModal({ kind: 'new' })}><Plus size={18} />ابدأ</button>
        </section>
      ) : (
        <ul className="bx-cards">
          {sorted.map(b => {
            const s = summaries.get(b.id)!;
            return (
              <li key={b.id}>
                <button type="button" onClick={() => setOpenId(b.id)}>
                  <span className="bx-cards__top">
                    <strong>{b.name}</strong>
                    <span className={`bx-status ${b.status === 'open' ? 'is-open' : ''}`}>{b.status === 'open' ? 'مفتوح' : 'مسكّر'}</span>
                  </span>
                  <Money value={s.profit} className={`bx-cards__profit ${s.profit < 0 ? 'is-loss' : 'is-gain'}`} />
                  <i className="bx-meter"><b className={s.profit < 0 ? 'is-loss' : ''} style={{ width: `${(Math.abs(s.profit) / scale) * 100}%` }} /></i>
                  <span className="bx-cards__meta">
                    <span>مبيعات <bdi dir="ltr">{money(s.revenue)}</bdi></span>
                    <span>مصاريف <bdi dir="ltr">{money(s.expensesTotal)}</bdi></span>
                    <span>{s.sold} قطعة</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {modal?.kind === 'new' && (
        <Sheet title="معرض جديد" hint="الاسم يكفي. يظل مفتوحاً حتى تسكّره." onClose={() => setModal(null)}>
          <form onSubmit={createBooth} className="bx-form">
            <label className="bx-field">
              <span>اسم المعرض أو البوث</span>
              <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="مثلاً: معرض الأفنيوز" maxLength={60} />
            </label>
            <button type="submit" className="bx-btn bx-btn--primary bx-btn--wide"><Check size={18} />ابدأ المعرض</button>
          </form>
        </Sheet>
      )}
    </div>
  );
};

export default BoothsPage;
