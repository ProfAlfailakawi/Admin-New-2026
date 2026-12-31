import React from 'react';
import { DnaRing } from './dna/DnaKit';
import { DnaDonut, type DnaDonutSlice } from './dna/DnaDonut';

export interface ReportsInsightsProps {
  /** Invoices shown in the table below (already filtered by the page). */
  invoiceCount: number;
  paidCount: number;
  /** The same two totals the KPI cards above display. */
  salesTotal: number;
  profitTotal: number;
  /** Payment-method breakdown of the displayed invoices. */
  methods: DnaDonutSlice[];
}

/** Display-only infographic strip for the reports page. It never computes business numbers itself. */
export function ReportsInsights({ invoiceCount, paidCount, salesTotal, profitTotal, methods }: ReportsInsightsProps) {
  const paidPct = invoiceCount > 0 ? (paidCount / invoiceCount) * 100 : null;
  const marginPct = salesTotal > 0 ? (profitTotal / salesTotal) * 100 : null;
  if (invoiceCount === 0) return null;
  return (
    <div className="sales__insights" dir="rtl">
      <div className="flex items-center justify-around gap-4">
        <div className="flex flex-col items-center gap-2 text-center">
          <DnaRing value={paidPct} size={72} stroke={6} tone="mint" playKey="reports:ring:paid" ariaLabel={paidPct == null ? 'نسبة المدفوع غير متوفرة' : `نسبة العمليات المدفوعة ${Math.round(paidPct)}%`} />
          <span className="text-[12px] font-semibold text-slate-500">عمليات مدفوعة</span>
        </div>
        <div className="flex flex-col items-center gap-2 text-center">
          <DnaRing value={marginPct} size={72} stroke={6} tone="amber" playKey="reports:ring:margin" drawDelay={150} ariaLabel={marginPct == null ? 'هامش الربح غير متوفر' : `هامش الربح قبل المصاريف ${Math.round(marginPct)}%`} />
          <span className="text-[12px] font-semibold text-slate-500">هامش الربح<br />قبل المصاريف</span>
        </div>
      </div>

      <div>
        <div className="text-[12px] font-semibold text-slate-500 mb-2">طرق الدفع</div>
        {methods.length > 0 ? (
          <DnaDonut slices={methods} size={96} stroke={14} playKey="reports:donut:methods" drawDelay={600} ariaLabel="توزيع العمليات حسب طريقة الدفع" />
        ) : (
          <span className="text-xs font-bold text-slate-400">—</span>
        )}
      </div>
    </div>
  );
}
