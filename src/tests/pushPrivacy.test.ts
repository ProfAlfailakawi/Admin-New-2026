import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { sanitizeAdminPushText } from '../lib/pushPrivacy';

const server = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');

// Everything a push must never show: a name, a phone, a customer's words, an amount, sales/profit, an id.
const SENSITIVE = ['محمد العتيبي', '96551234567', 'أبغى أغيّر عنواني', '12.500', '1250.750', '387.250', 'INV-90017', 'ORD-5521', 'a@b.com'];

const originals: Record<string, { title: string; body: string }> = {
  invoice_paid: { title: '✅ تم دفع فاتورة', body: 'تم دفع الفاتورة INV-90017 — القيمة 12.500 د.ك' },
  payment_paid: { title: '✅ تم دفع طلب', body: 'تم دفع الطلب ORD-5521 — 12.500 د.ك' },
  payment_failed: { title: '❌ فشل دفع طلب', body: 'فشل دفع الطلب ORD-5521 — القيمة 12.500 د.ك' },
  invoice_payment_failed: { title: '❌ فشلت عملية الدفع', body: 'فشلت عملية الدفع للفاتورة INV-90017 12.500 د.ك' },
  payment_pending_immediate: { title: '⏳ طلب لم يدفع', body: 'الطلب ORD-5521 لم يتم دفعه بعد دقيقتين — القيمة 12.500 د.ك' },
  invoice_pending_immediate: { title: '⏳ فاتورة لم تُدفع', body: 'الفاتورة INV-90017 لم يتم دفعها — 12.500 د.ك' },
  payment_pending_10min: { title: '⏳ طلب لم يُدفع بعد', body: 'الطلب ORD-5521 صار له 30 دقيقة بدون دفع — القيمة 12.500 د.ك' },
  invoice_pending_10min: { title: '⏳ فاتورة لم تُدفع', body: 'الفاتورة INV-90017 لم تُدفع بعد 30 دقيقة 12.500 د.ك' },
  qatia_completed: { title: '✅ اكتملت القطية', body: 'اكتملت القطية للطلب ORD-5521 — 12.500 د.ك' },
  whatsapp_support: { title: 'عميل يطلب دعم واتساب', body: 'محمد العتيبي: أبغى أغيّر عنواني 96551234567 a@b.com' },
  daily_summary: { title: '🌙 ملخص اليوم', body: 'الطلبات: 9 ✅ | المبيعات: 1250.750 د.ك | الربح: 387.250 د.ك' },
  sales_over_200: { title: '🔥 المبيعات كسرت 200 د.ك', body: 'وصلنا 1250.750 د.ك اليوم' },
  order_spike: { title: '⚡ ضغط طلبات عالي', body: 'آخر ساعة فيها 7 طلب — جهزوا المطبخ' },
  whatsapp_needs_auth: { title: '🔑 واتساب يحتاج إعادة ربط', body: 'البوت متوقف' },
  general: { title: 'اختبار محمد العتيبي', body: 'ORD-5521 12.500' },
};

describe('admin push text carries words and counts only', () => {
  for (const [type, original] of Object.entries(originals)) {
    it(`${type}: none of the sensitive inputs survive`, () => {
      const out = sanitizeAdminPushText(type, original);
      for (const s of SENSITIVE) {
        expect(out.title).not.toContain(s);
        expect(out.body).not.toContain(s);
      }
      expect(out.title.length).toBeGreaterThan(0);
      expect(out.body.length).toBeGreaterThan(0);
      expect(/\d+\.\d{3}/.test(out.title + out.body)).toBe(false);
    });
    it(`${type}: idempotent`, () => {
      const once = sanitizeAdminPushText(type, original);
      expect(sanitizeAdminPushText(type, once)).toEqual(once);
    });
  }

  it('the order spike keeps its count as a plain number of orders', () => {
    expect(sanitizeAdminPushText('order_spike', originals.order_spike).body).toBe('آخر ساعة فيها ٧ طلب.');
    expect(sanitizeAdminPushText('order_spike', { body: 'آخر ساعة فيها محمد' }).body).not.toContain('محمد');
  });

  it('an unknown or hostile alert type falls back to the generic text', () => {
    expect(sanitizeAdminPushText('__proto__', originals.general).title).toBe('تنبيه جديد');
    expect(sanitizeAdminPushText('constructor', originals.general).title).toBe('تنبيه جديد');
    expect(sanitizeAdminPushText('', originals.general).title).toBe('تنبيه جديد');
  });

  it('every alertType literal used by server.ts has an explicit text (a new one must be added on purpose)', () => {
    const used = new Set([...server.matchAll(/alertType: "([a-z0-9_]+)"/g)].map((m) => m[1]));
    used.delete('admin_device_test'); // own-device test, text typed by the admin
    used.delete('general');
    for (const type of used) {
      const out = sanitizeAdminPushText(type, { title: 'x', body: 'y' });
      expect(out.title, type).not.toBe('تنبيه جديد');
    }
  });
});

describe('the sending choke points use it, and ids/routes are untouched', () => {
  it('the FCM data message and the APNs alert are sanitised', () => {
    expect(server).toContain('const visiblePush = sanitizeAdminPushText(normalizedAlertType, { title, body });');
    expect(server).toContain('title: visiblePush.title,');
    expect(server).toContain('const visiblePush = sanitizeAdminPushText(alertType, { title: alert.title, body: alert.body });');
    expect(server).toContain('body: visiblePush.body,');
  });
  it('the event id, tag and alert type still come from the original input', () => {
    expect(server).toContain('const normalizedNotificationTag = String(notificationTag || smartNotificationTag(normalizedAlertType, normalizedUrl, normalizedEventId));');
    expect(server).toContain('eventId: normalizedEventId,\n        parentEventId: normalizedEventId,\n        notificationTag: normalizedNotificationTag,');
    expect(server).toContain('{ url: input.url, alertType: input.alertType, eventId: input.eventId }');
  });
  it('the new-order push no longer ships the amount or the order number in visible text', () => {
    const fn = server.slice(server.indexOf('async function sendNewOrderPushNotification'));
    const head = fn.slice(0, fn.indexOf('archivePushDeliveryAttempts'));
    expect(head).not.toMatch(/total: String\(total/);
    expect(head).not.toContain('الطلب ${orderNumber');
  });
  it('the archive keeps the original text for the in-app log', () => {
    expect(server).toContain('title: String(title || "تنبيه"),\n      body: String(body || ""),\n      alertType: normalizedAlertType,');
  });
});
