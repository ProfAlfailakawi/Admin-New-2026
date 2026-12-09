import React, { useEffect, useMemo, useState } from 'react';
import { AppState } from '../types';
import { getKitchenNowDecision, getKuwaitiSeasonalMove } from '../lib/ai-engine';
import { getProductQualityReport } from '../lib/command-quality';
import { cn, safeFormatCurrency, formatKuwaitiTimeOnly } from '../lib/utils';
import { buildTodayReceipt, kuwaitDayKey } from '../lib/todayReceipt';
import { AlertCircle, Target, Users, TrendingUp, Zap, ShieldAlert, ChevronDown, ChevronUp, Coffee, Sun, Utensils } from 'lucide-react';

interface Props {
  data: AppState;
  dateFilter?: 'day' | 'week' | 'month' | 'year' | 'all';
  onNavigate?: (page: string, payload?: any) => void;
  partnerMode?: boolean;
}

export function CommandBrief({ data, dateFilter = 'day', onNavigate, partnerMode = false }: Props) {
  const hour = new Date().getHours();
  const greeting = hour >= 17 && hour < 22
    ? { Icon: Coffee, title: 'تحية مسائية هادئة', sub: 'وقت مناسب لمراجعة أرقامك والتحضير للغد.' }
    : hour >= 5 && hour < 12
      ? { Icon: Sun, title: 'صباح الخير، يوم جديد وفرص جديدة', sub: 'مركز القيادة جاهز لقراءة نبض اليوم ومتابعة أهم المؤشرات.' }
      : hour >= 12 && hour < 17
        ? { Icon: Utensils, title: 'مرحباً، وقت الغداء والتركيز!', sub: 'تابع الحركة، الطلبات، والفرص من مركز القيادة.' }
        : { Icon: Coffee, title: 'نظرة هادئة على الأرقام', sub: 'هدوء الليل أفضل وقت لمراجعة الأداء والتجهيز للغد.' };
  const [isExpanded, setIsExpanded] = useState(false);
  const nowDecision = useMemo(() => getKitchenNowDecision(data, 'dashboard'), [data]);
  const seasonalMove = useMemo(() => getKuwaitiSeasonalMove(data), [data]);
  const qualityReport = useMemo(() => getProductQualityReport(data), [data]);

   const brief = useMemo(() => {
    const lines = [];
    const now = new Date();
    
    // Calculate cutoff based on dateFilter
    let cutoff: Date | null = new Date();
    if (dateFilter === 'day') {
      cutoff.setHours(0, 0, 0, 0);
    } else if (dateFilter === 'week') {
      cutoff.setDate(cutoff.getDate() - 7);
    } else if (dateFilter === 'month') {
      cutoff.setMonth(cutoff.getMonth() - 1);
    } else if (dateFilter === 'year') {
      cutoff.setFullYear(cutoff.getFullYear() - 1);
    } else {
      cutoff = null; // 'all'
    }

    const filteredInvoices = data.invoices?.filter(i => {
      if (!cutoff) return true;
      const d = new Date(i.date);
      return d >= cutoff && !i.isDeleted;
    }) || [];

    const totalSales = filteredInvoices.reduce((sum, inv) => sum + inv.totalAmount, 0);

    // 0. Humanized Kuwaiti System Voice (صديق صدوق)
    if (dateFilter === 'day') {
        if (totalSales > 100) {
            lines.push({
               icon: <TrendingUp size={16} className="text-emerald-400" />,
               text: `كفو! اليوم كسرنا حاجز المبيعات، عساها مداخيل العافية`
            });
        } else if (totalSales > 0 && totalSales <= 100) {
            lines.push({
               icon: <TrendingUp size={16} className="text-blue-400" />,
               text: `ماشيين صح، المبيعات زينة اليوم، بس نقدر نشد حيلنا أكثر!`
            });
        } else {
            lines.push({
               icon: <Zap size={16} className="text-amber-400" />,
               text: `الوضع هادي شوي اليوم.. تبيني أطلع لك قائمة بالعملاء اللي قاطعونا من شهرين وندز لهم رسالة كود خصم، ونحرّك السوق؟`
            });
        }
    } else {
        if (totalSales > 500) {
            lines.push({
               icon: <TrendingUp size={16} className="text-emerald-400" />,
               text: `أرقام تبيض الوجه، الأداء قوي جداً، استمر على هالمستوى!`
            });
        }
    }

    // 1. Demand Prediction
    // Find the zone with the most recent orders based on the filter
    const recentInvoices = filteredInvoices;
    
    if (recentInvoices.length > 0 && data.zones) {
      const zoneCounts: Record<string, number> = {};
      recentInvoices.forEach(inv => {
        if (inv.deliveryInfo?.zoneName) {
          zoneCounts[inv.deliveryInfo.zoneName] = (zoneCounts[inv.deliveryInfo.zoneName] || 0) + 1;
        } else if (inv.area) { // Fallback if no zoneName but area is present
           zoneCounts[inv.area] = (zoneCounts[inv.area] || 0) + 1;
        }
      });
      const sortedZones = Object.keys(zoneCounts).sort((a, b) => zoneCounts[b] - zoneCounts[a]);
      const topZoneName = sortedZones[0];
      
      const dateText = dateFilter === 'day' ? 'اليوم' : 
                       dateFilter === 'week' ? 'هذا الأسبوع' : 
                       dateFilter === 'month' ? 'هذا الشهر' : 
                       dateFilter === 'year' ? 'هذا العام' : 'كل الأوقات';

      if (topZoneName && zoneCounts[topZoneName] >= 2) {
        lines.push({
          icon: <TrendingUp size={16} className="text-amber-500" />,
          text: `الطلب متزايد على منطقة ${topZoneName} خلال ${dateText} (${zoneCounts[topZoneName]} طلبات).`
        });
      }
    }
    
    if (lines.length === 0) {
      const dateText = dateFilter === 'day' ? 'اليوم' : 
                       dateFilter === 'week' ? 'هذا الأسبوع' : 
                       dateFilter === 'month' ? 'هذا الشهر' : 
                       dateFilter === 'year' ? 'هذا العام' : 'كل الأوقات';
      
      lines.push({
        icon: <TrendingUp size={16} className="text-blue-500" />,
        text: `لا توجد بيانات كافية لتوقع ذروة الطلبات خلال ${dateText}.`
      });
    }

    // Calculate product sales to use for margins/stock metrics
    const productSales: Record<string, number> = {};
    (data.invoices || []).forEach(inv => {
      if (inv.isDeleted) return;
      (inv.items || []).forEach(item => {
         productSales[item.productId] = (productSales[item.productId] || 0) + item.quantity;
      });
    });

    // 2. High Margin / Low Visibility
    const productsWithMargin = data.products?.filter(p => p.cost && p.price > p.cost) || [];
    if (productsWithMargin.length > 0) {
      const sortedByMargin = [...productsWithMargin].sort((a, b) => {
        const marginA = ((a.price - (a.cost || 0)) / a.price) * 100;
        const marginB = ((b.price - (b.cost || 0)) / b.price) * 100;
        return marginB - marginA;
      });
      
      const hiddenGem = sortedByMargin.find(p => (productSales[p.id] || 0) < 5); // Low sales but high margin
      if (hiddenGem) {
        const marginPct = (((hiddenGem.price - hiddenGem.cost) / hiddenGem.price) * 100).toFixed(0);
        lines.push({
          icon: <Zap size={16} className="text-emerald-500" />,
          text: `صنف "${hiddenGem.name}" يحقق هامش ربح ${marginPct}% لكن مبيعاته منخفضة، يحتاج لتسويق أكبر.`
        });
      }
    }

    // 3. Churn Risk
    if (data.customers && data.customers.length > 0) {
      const atRiskCustomer = data.customers.reduce((riskTarget, c) => {
         if (!c.lastOrderDate) return riskTarget;
         const daysSinceRecord = (now.getTime() - new Date(c.lastOrderDate).getTime()) / (1000 * 60 * 60 * 24);
         const isRisk = daysSinceRecord > 30 && c.totalOrders > 1 && c.totalSpent > 50;
         if (!isRisk) return riskTarget;
         if (!riskTarget) return c;
         if (c.totalSpent > riskTarget.totalSpent) return c; // Prioritize highest spender at risk
         return riskTarget;
      }, null as any);

      if (atRiskCustomer) {
         lines.push({
          icon: <Users size={16} className="text-rose-500" />,
          text: `العميل الذهبي "${atRiskCustomer.name}" معرض للانقطاع (أكثر من 30 يوم بلا طلب).`
        });
      }
    }

    // 4. Operations / Suppliers
    if (data.suppliers && data.suppliers.length > 0) {
      const pendingSuppliers = data.suppliers.filter(s => s.status === 'pending' || s.status === 'partially_paid');
      const totalPending = pendingSuppliers.reduce((sum, s) => sum + s.balance, 0);
      if (totalPending > 0) {
         lines.push({
            icon: <AlertCircle size={16} className="text-orange-500" />,
            text: `الخطر التشغيلي: التزامات معلقة للموردين بقيمة ${totalPending.toFixed(3)} د.ك.`
         });
      }
    }

    // 5. Best Decision Today
    const pendingInvoices = filteredInvoices.filter(i => i.status === 'pending' || i.status === 'processing');
    if (pendingInvoices.length >= 3) {
      lines.push({
        icon: <Target size={16} className="text-indigo-500" />,
        text: `أفضل قرار: التركيز على تسريع التنفيذ لوجود طلبات قيد الانتظار حالياً.`
      });
    } else {
      lines.push({
        icon: <Target size={16} className="text-indigo-500" />,
        text: `أفضل قرار اليوم: التركيز على تسويق المنتجات ذات الهامش المرتفع في اللحظات الهادئة.`
      });
    }

    // 6. General
    lines.push({
      icon: <ShieldAlert size={16} className="text-slate-600" />,
      text: "راقب التكاليف التشغيلية لضمان ثبات الهامش الربحي."
    });

    return lines.slice(0, 6); // Max 6 lines
  }, [data, dateFilter]);

  // The Kuwait day: checked every minute, so the date and the receipt roll over at midnight on an open dashboard.
  const [dayKey, setDayKey] = useState(() => kuwaitDayKey());
  useEffect(() => {
    const tick = () => setDayKey((prev) => { const next = kuwaitDayKey(); return next === prev ? prev : next; });
    const id = window.setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, []);
  const receipt = useMemo(() => buildTodayReceipt(data.invoices, new Date(), data.products), [data.invoices, data.products, dayKey]);
  const todayLabel = useMemo(
    () => new Intl.DateTimeFormat('ar-KW-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kuwait' }).format(new Date()),
    [dayKey],
  );
  const lastAtLabel = receipt.lastAt ? formatKuwaitiTimeOnly(receipt.lastAt) : '—';
  const canOpenPriority = !partnerMode && !!onNavigate;
  const openPriority = (e: React.SyntheticEvent) => {
    if (!canOpenPriority) return;
    e.stopPropagation();
    onNavigate!('products', { scrollTarget: 'product-quality-board' });
  };

  return (
    <section className="cb-today" dir="rtl" aria-label="اليوم">
      {/* «اليوم»: سطر واحد بأهم شيء الآن، ثم «إيصال اليوم» بثلاثة أرقام. طبقة واحدة، فعل واحد. */}
      <div className="cb-today__head">
        <div className="min-w-0">
          <p className="cb-today__kicker">اليوم · {todayLabel}</p>
          <h2 className="cb-today__title">{greeting.title}</h2>
        </div>
        <button
          type="button"
          className="cb-today__toggle"
          aria-expanded={isExpanded}
          aria-label={isExpanded ? 'إخفاء الموجز' : 'عرض الموجز كاملاً'}
          onClick={() => setIsExpanded(!isExpanded)}
        >
          {isExpanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
        </button>
      </div>

      <p
        className={cn('cb-today__line', canOpenPriority && 'is-link')}
        role={canOpenPriority ? 'button' : undefined}
        tabIndex={canOpenPriority ? 0 : undefined}
        onClick={openPriority}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPriority(e); }
        }}
      >
        <Target size={15} className="cb-today__line-icon" aria-hidden="true" />
        <span>{qualityReport.decision || nowDecision.decision}</span>
      </p>

      <div className="cb-receipt" aria-label="إيصال اليوم">
        <div className="cb-receipt__cell">
          <span className="cb-receipt__label">فواتير اليوم</span>
          <span className="cb-receipt__value">{receipt.count}</span>
        </div>
        {!partnerMode && (
          <div className="cb-receipt__cell">
            <span className="cb-receipt__label">مبيعات اليوم</span>
            <span className="cb-receipt__value"><span className="cb-receipt__num">{safeFormatCurrency(receipt.total)}</span> <small>د.ك</small></span>
          </div>
        )}
        <div className="cb-receipt__cell">
          <span className="cb-receipt__label">آخر فاتورة</span>
          <span className="cb-receipt__value">{lastAtLabel}</span>
        </div>
      </div>

      {isExpanded && (
        <div className="cb-today__more">
          <div className="cb-today__focus">
            <p className="cb-today__kicker">الأهم الآن</p>
            <h3 className="cb-today__focus-title">{qualityReport.title}</h3>
            <p className="cb-today__focus-body">{qualityReport.action}</p>
            <dl className="cb-today__pair">
              <div><dt>فرصة</dt><dd>{qualityReport.opportunity?.title || 'لا توجد فرصة عاجلة'}</dd></div>
              <div><dt>تنبيه</dt><dd>{qualityReport.risk?.title || 'لا يوجد تنبيه مهم'}</dd></div>
              <div><dt>جودة المنيو</dt><dd className="tabular-nums">{qualityReport.score}%</dd></div>
            </dl>
          </div>
          <ul className="cb-today__list">
            {brief.map((item, idx) => (
              <li key={idx}>
                <span className="cb-today__list-icon" aria-hidden="true">{item.icon}</span>
                <span>{item.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
