// Notification privacy: what a visible push (iPhone lock screen, web notification) may say.
//
// Most pushes carry only words and counts. Invoice payment reminders are an explicit owner-
// requested exception (Dec 14 2026): show that invoice's id and amount so the unpaid payment
// is identifiable. These reminders are built from invoice fields only; customer name, phone
// and message text remain absent. The push still carries `url`, `eventId`, `alertType` and the
// notification tag, so tapping a reminder opens the matching invoice in the admin ledger.
//
// This is applied at the two sending choke points in server.ts (the FCM data message and the
// APNs alert), AFTER the event id, tag and TTL were computed from the original input. The
// archive (`pushEvents`, behind login) keeps the original text for the in-app log.
//
// It is idempotent: sanitising an already-sanitised push gives the same push.

export type PushText = { title: string; body: string };

const OPEN_PANEL = "افتح اللوحة للتفاصيل.";
const GENERIC: PushText = { title: "تنبيه جديد", body: OPEN_PANEL };

const PAID: PushText = { title: "✅ وصلت دفعة جديدة", body: OPEN_PANEL };
const FAILED: PushText = { title: "❌ تعذّرت عملية دفع", body: OPEN_PANEL };

// Payment-adjacent kinds are wording only: no amount, no pay action.
const BY_ALERT_TYPE: Record<string, PushText> = {
  invoice_paid: PAID,
  payment_paid: PAID,
  payment_failed: FAILED,
  invoice_payment_failed: FAILED,
  payment_pending_immediate: { title: "⏳ طلب بانتظار الدفع", body: OPEN_PANEL },
  invoice_pending_immediate: { title: "⏳ فاتورة لم تُدفع", body: OPEN_PANEL },
  payment_pending_10min: { title: "⏳ طلب بانتظار الدفع منذ ٣٠ دقيقة", body: OPEN_PANEL },
  invoice_pending_10min: { title: "⏳ فاتورة لم تُدفع بعد 30 دقيقة", body: OPEN_PANEL },
  qatia_completed: { title: "✅ اكتملت القطية", body: OPEN_PANEL },
  whatsapp_support: { title: "رسالة عميل تنتظر ردك", body: "افتح مركز الدعم." },
  daily_summary: { title: "ملخص اليوم جاهز", body: "افتح اللوحة لرؤية الأرقام." },
  sales_over_200: { title: "🎯 بلغتم هدف مبيعات اليوم", body: OPEN_PANEL },
  order_spike: { title: "⚡ ضغط طلبات عالي", body: "ارتفع عدد الطلبات في آخر ساعة." },
  whatsapp_needs_auth: { title: "🔑 واتساب يحتاج إعادة ربط", body: "افتح مركز الواتساب لإعادة الربط." },
};

const toArabicDigits = (n: number) => String(n).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);

export function sanitizeAdminPushText(alertType: string, original?: Partial<PushText>): PushText {
  const type = String(alertType || "general");
  const known = Object.prototype.hasOwnProperty.call(BY_ALERT_TYPE, type) ? BY_ALERT_TYPE[type] : null;
  if (!known) return { ...GENERIC };
  if (type === "invoice_pending_immediate" || type === "invoice_pending_10min") {
    return {
      title: String(original?.title || known.title),
      body: String(original?.body || known.body),
    };
  }
  if (type === "order_spike") {
    // A count is allowed. Only a bare 1-3 digit number next to «طلب» is read; anything else is dropped.
    const raw = String(original?.body || "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
    const m = /(?:^|\s)(\d{1,3})\s*طلب/.exec(raw);
    if (m) return { title: known.title, body: `آخر ساعة فيها ${toArabicDigits(Number(m[1]))} طلب.` };
  }
  return { ...known };
}

// The real outgoing payloads, built here (pure) so tests can inspect exactly what leaves the server.
// Data-only on purpose: the service worker is the only thing that draws the web notification.
export function buildSmartAlertFcmData(i: {
  title: string; body: string; alertType: string; eventId: string; notificationTag: string; url: string;
  shouldRenotify: boolean; requireInteraction: boolean;
}): Record<string, string> {
  return {
    type: "smart_alert",
    alertType: i.alertType,
    eventId: i.eventId,
    parentEventId: i.eventId,
    notificationTag: i.notificationTag,
    url: i.url,
    click_action: i.url,
    title: String(i.title || "تنبيه"),
    body: String(i.body || ""),
    icon: "/ios-icon-192-v6.png",
    badge: "/ios-icon-192-v6.png",
    renotify: String(Boolean(i.shouldRenotify)),
    requireInteraction: String(Boolean(i.requireInteraction)),
  };
}

export function buildApnsAdminPayload(title: string, body: string, data: Record<string, string> = {}): { aps: { alert: PushText; sound: string; category: string; "thread-id": string } } & Record<string, any> {
  return {
    aps: { alert: { title, body }, sound: "default", category: "ADMIN_ALERT", "thread-id": String(data.alertType || "admin") },
    ...data,
  };
}
