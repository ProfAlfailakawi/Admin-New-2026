import React, { useMemo } from "react";
import { ArrowLeft } from "lucide-react";
import type { AppState } from "../types";
import { getKitchenNowDecision } from "../lib/ai-engine";
import { getProductQualityReport } from "../lib/command-quality";
import type { PulseOrbitOrder } from "./ExecutivePulseOrbit";
import "./pulse-hero.css";

/**
 * «النبض التنفيذي» — presentation only. Every number comes from values the dashboard already
 * computes (margin, sales, costs, profit, today's paid orders, period buckets). Nothing is
 * written, subscribed or fetched here.
 */

export interface PulseBucket {
  sales: number;
  cost: number;
}

type DateFilter = "day" | "week" | "month" | "year" | "all";

interface Props {
  data: AppState;
  margin: number;
  sales: number;
  cost: number;
  profit: number;
  periodLabel: string;
  todayPaid: PulseOrbitOrder[];
  buckets: PulseBucket[];
  previousSales: number | null;
  pendingOrders: number;
  dateFilter: DateFilter;
  onDateFilter: (f: DateFilter) => void;
  onNavigate?: (page: string, payload?: any) => void;
}

const fmt0 = (v: number) => Math.round(v || 0).toLocaleString("en-US");
const splitKwd = (v: number) => {
  const s = Number(v || 0).toFixed(3);
  const [i, d] = s.split(".");
  return { int: Number(i).toLocaleString("en-US"), dec: d };
};

/** Sparkline path (area + line) in a 300x90 box. Flat line when there is no data. */
function sparkPaths(values: number[]) {
  const pts = values.length > 1 ? values : [0, ...(values.length ? values : [0])];
  const max = Math.max(...pts, 0);
  const step = 300 / (pts.length - 1);
  const xy = pts.map((v, i) => [i * step, max > 0 ? 84 - (v / max) * 70 : 80] as const);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  return { line, area: `${line} L300 90 L0 90 Z` };
}

function Spark({ values, id }: { values: number[]; id: string }) {
  const { line, area } = sparkPaths(values);
  return (
    <svg className="ph-spark" viewBox="0 0 300 90" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e9c46a" stopOpacity=".35" />
          <stop offset="1" stopColor="#e9c46a" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke="#e9c46a" strokeWidth="2.2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** 270° gauge with ticks; value is the margin %, full scale 40%. */
function Gauge({ value }: { value: number }) {
  const S = 500, c = S / 2, R = S * 0.36, sw = 270, a0 = 90 + (360 - sw) / 2, max = 40;
  const P = (a: number, r: number) => [c + r * Math.cos((a * Math.PI) / 180), c + r * Math.sin((a * Math.PI) / 180)];
  const arc = (a1: number, a2: number, r: number) => {
    const [x0, y0] = P(a1, r), [x1, y1] = P(a2, r);
    return `M${x0} ${y0}A${r} ${r} 0 ${a2 - a1 > 180 ? 1 : 0} 1 ${x1} ${y1}`;
  };
  const f = Math.max(0, Math.min(value / max, 1));
  const ae = a0 + sw * f;
  const [hx, hy] = P(ae, R);
  const ticks = Array.from({ length: 41 }, (_, i) => {
    const a = a0 + (sw * i) / 40, big = i % 10 === 0;
    const [x0, y0] = P(a, R + S * 0.06), [x1, y1] = P(a, R + S * (big ? 0.095 : 0.08));
    return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1} stroke="#cfc6a8" strokeWidth={big ? 1.6 : 0.8} opacity={big ? 0.9 : 0.55} />;
  });
  return (
    <svg className="ph-gauge-svg" viewBox={`0 0 ${S} ${S}`} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="phGaugeGrad" x1="0" x2="1">
          <stop offset="0" stopColor="#e9c46a" stopOpacity=".25" />
          <stop offset="1" stopColor="#e9c46a" />
        </linearGradient>
      </defs>
      <path d={arc(a0, a0 + sw, R)} fill="none" stroke="rgba(255,255,255,.1)" strokeWidth={4} strokeLinecap="round" />
      {f > 0 && <path d={arc(a0, ae, R)} fill="none" stroke="url(#phGaugeGrad)" strokeWidth={4} strokeLinecap="round" />}
      {ticks}
      <circle cx={hx} cy={hy} r={S * 0.045} fill="#e9c46a" opacity={0.18} />
      <circle cx={hx} cy={hy} r={S * 0.02} fill="#e9c46a" />
    </svg>
  );
}

const FILTERS: { id: DateFilter; label: string }[] = [
  { id: "day", label: "اليوم" },
  { id: "week", label: "7 أيام" },
  { id: "month", label: "30 يوماً" },
  { id: "year", label: "السنة" },
  { id: "all", label: "الكل" },
];

function minutesAgo(t: number) {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 1) return "الآن";
  if (m < 60) return `قبل ${m} دقيقة`;
  const h = Math.round(m / 60);
  return h < 24 ? `قبل ${h} ساعة` : "";
}

export function ExecutivePulseHero(props: Props) {
  const { data, margin, sales, cost, profit, periodLabel, todayPaid, buckets, previousSales, pendingOrders, dateFilter, onDateFilter, onNavigate } = props;

  const quality = useMemo(() => getProductQualityReport(data), [data]);
  const nowDecision = useMemo(() => getKitchenNowDecision(data, "dashboard"), [data]);
  const decision = quality.decision || nowDecision.decision;

  const salesSeries = buckets.map((b) => b.sales);
  // Today's paid orders: cumulative count by hour up to now.
  const todaySeries = useMemo(() => {
    const hours = new Date().getHours() + 1;
    const per = new Array(Math.max(2, hours)).fill(0);
    todayPaid.forEach((o) => {
      const h = new Date(o.time).getHours();
      if (h < per.length) per[h] += 1;
    });
    let acc = 0;
    return per.map((v) => (acc += v));
  }, [todayPaid]);
  const latest = todayPaid.reduce<PulseOrbitOrder | null>((a, o) => (!a || o.time > a.time ? o : a), null);

  const salesDelta = previousSales && previousSales > 0 ? ((sales - previousSales) / previousSales) * 100 : null;
  const barMax = Math.max(1e-9, ...buckets.flatMap((b) => [b.sales, b.cost]));
  const k = splitKwd(sales);
  const lowStock = (data.products || []).filter((p: any) => p?.isOutOfStock === true).length;

  return (
    <section className="ph" dir="rtl" aria-label="النبض التنفيذي">
      <div className="ph-top">
        <div className="ph-hello">
          <span>{periodLabel}</span>
          <b>النبض التنفيذي</b>
        </div>
        <div className="ph-seg ph-glass" role="group" aria-label="الفترة">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" className={dateFilter === f.id ? "on" : undefined} aria-pressed={dateFilter === f.id} onClick={() => onDateFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="ph-grid">
        <div className="ph-card ph-glass ph-hero">
          <div className="ph-lab">هامش الربح بعد المصاريف · {periodLabel}</div>
          <div className="ph-gauge">
            <Gauge value={margin} />
            <div className="ph-gv">
              <div className="t">صافي الهامش</div>
              <div className="n" dir="ltr">
                {margin.toFixed(1)}
                <small>%</small>
              </div>
            </div>
          </div>
          <div className="ph-trio">
            <div><small>المبيعات</small><b dir="ltr">{fmt0(sales)}</b></div>
            <div><small>التكاليف</small><b dir="ltr">{fmt0(cost)}</b></div>
            <div><small>صافي الربح</small><b dir="ltr" className="gold">{fmt0(profit)}</b></div>
          </div>
        </div>

        <div className="ph-card ph-glass ph-kpi">
          <div className="ph-lab">المبيعات</div>
          {salesDelta !== null && (
            <span className={salesDelta >= 0 ? "ph-up" : "ph-up down"} dir="ltr">
              {salesDelta >= 0 ? "▲" : "▼"} {Math.abs(salesDelta).toFixed(0)}%
            </span>
          )}
          <div className="ph-big" dir="ltr">
            {k.int}
            <small>.{k.dec}</small>
          </div>
          <div className="ph-u">دينار كويتي</div>
          <Spark values={salesSeries} id="phSparkSales" />
        </div>

        <div className="ph-card ph-glass ph-kpi">
          <div className="ph-lab">طلبات مدفوعة اليوم</div>
          <div className="ph-big">{todayPaid.length}</div>
          <div className="ph-u">
            {latest ? (
              <>
                آخرها {minutesAgo(latest.time)} · <span dir="ltr">{fmt0(latest.total)}</span> د.ك
              </>
            ) : (
              "لا طلبات مدفوعة بعد اليوم"
            )}
          </div>
          <Spark values={todaySeries} id="phSparkToday" />
        </div>

        <div className="ph-card ph-glass ph-chart">
          <div className="ph-lab">المبيعات مقابل التكاليف</div>
          <div className="ph-bars" aria-hidden="true">
            {buckets.map((b, i) => (
              <div key={i} className="ph-bar">
                <i style={{ height: `${(b.sales / barMax) * 100}%` }} className="s" />
                <i style={{ height: `${(b.cost / barMax) * 100}%` }} className="c" />
              </div>
            ))}
          </div>
          <div className="ph-leg">
            <span>المبيعات</span>
            <span>التكاليف</span>
          </div>
        </div>

        <div className="ph-card ph-prio">
          <div className="ph-lab">أولوية الآن</div>
          <div className="ph-pt">{decision}</div>
          <div className="ph-pb">
            <span>جودة المنيو {quality.score}%</span>
            {onNavigate && (
              <button type="button" className="go" onClick={() => onNavigate("products", { scrollTarget: "product-quality-board" })}>
                نفّذ <ArrowLeft size={13} aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="ph-more">
            <button type="button" onClick={() => onNavigate?.("orders")} disabled={!onNavigate}>
              <b>{pendingOrders}</b> طلبات بانتظار المعالجة
            </button>
            <div>
              <b>{lowStock}</b> أصناف نفد مخزونها
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default ExecutivePulseHero;
