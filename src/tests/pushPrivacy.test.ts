import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildApnsAdminPayload, buildSmartAlertFcmData, sanitizeAdminPushText } from '../lib/pushPrivacy';

const server = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8');

// Sensitive values stay hidden except on owner-requested payment detail alerts.
const SENSITIVE = ['محمد العتيبي', '96551234567', 'أبغى أغيّر عنواني', '12.500', '1250.750', '387.250', 'INV-90017', 'ORD-5521', 'a@b.com'];

const originals: Record<string, { title: string; body: string }> = {
  invoice_paid: { title: '✅ تم دفع فاتورة', body: 'تم دفع الفاتورة INV-90017 — القيمة 12.500 د.ك' },
  payment_paid: { title: '✅ تم دفع طلب', body: 'تم دفع الطلب ORD-5521 — 12.500 د.ك' },
  payment_failed: { title: '❌ فشل دفع طلب', body: 'فشل دفع الطلب ORD-5521 — القيمة 12.500 د.ك' },
  invoice_payment_failed: { title: '❌ فشلت عملية الدفع', body: 'فشلت عملية الدفع للفاتورة INV-90017 12.500 د.ك' },
  payment_pending_immediate: { title: '⏳ طلب لم يدفع', body: 'الطلب ORD-5521 لم يتم دفعه بعد دقيقتين — القيمة 12.500 د.ك' },
  invoice_pending_immediate: { title: '⏳ فاتورة لم تُدفع', body: 'الفاتورة INV-90017 لم يتم دفعها بعد 10 دقيقة — القيمة 12.500 د.ك' },
  payment_pending_10min: { title: '⏳ طلب لم يُدفع بعد', body: 'الطلب ORD-5521 صار له 30 دقيقة بدون دفع — القيمة 12.500 د.ك' },
  invoice_pending_10min: { title: '⏳ فاتورة لم تُدفع بعد 30 دقيقة', body: 'الفاتورة INV-90017 لم تُدفع بعد 30 دقيقة — القيمة 12.500 د.ك' },
  qatia_completed: { title: '✅ اكتملت القطية', body: 'اكتملت القطية للطلب ORD-5521 — 12.500 د.ك' },
  whatsapp_support: { title: 'عميل يطلب دعم واتساب', body: 'محمد العتيبي: أبغى أغيّر عنواني 96551234567 a@b.com' },
  daily_summary: { title: '🌙 ملخص اليوم', body: 'الطلبات: 9 ✅ | المبيعات: 1250.750 د.ك | الربح: 387.250 د.ك' },
  sales_over_200: { title: '🔥 المبيعات كسرت 200 د.ك', body: 'وصلنا 1250.750 د.ك اليوم' },
  order_spike: { title: '⚡ ضغط طلبات عالي', body: 'آخر ساعة فيها 7 طلب — جهزوا المطبخ' },
  whatsapp_needs_auth: { title: '🔑 واتساب يحتاج إعادة ربط', body: 'البوت متوقف' },
  general: { title: 'اختبار محمد العتيبي', body: 'ORD-5521 12.500' },
};

describe('admin push text preserves payment details for the requested alert types', () => {
  for (const [type, original] of Object.entries(originals)) {
    it(`${type}: applies its visible-text policy`, () => {
      const out = sanitizeAdminPushText(type, original);
      if (['invoice_pending_immediate', 'invoice_pending_10min', 'payment_pending_10min', 'invoice_paid', 'payment_paid'].includes(type)) {
        expect(out).toEqual(original);
        expect(out.body).toContain('12.500');
      } else {
        for (const s of SENSITIVE) {
          expect(out.title).not.toContain(s);
          expect(out.body).not.toContain(s);
        }
        expect(/\d+\.\d{3}/.test(out.title + out.body)).toBe(false);
      }
      expect(out.title.length).toBeGreaterThan(0);
      expect(out.body.length).toBeGreaterThan(0);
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

// Drives the same steps the two sinks in server.ts run: sanitise the visible text, then build the real
// outgoing payload with the ORIGINAL event id / tag / url / alert type.
const PHONE = '96551234567';
const NAME = 'محمد العتيبي';
const TEXT = 'أبغى أغيّر عنواني';
const EMAIL = 'a@b.com';
const inputs = [
  { alertType: 'whatsapp_support', title: 'عميل يطلب دعم واتساب', body: `${NAME}: ${TEXT} ${PHONE} ${EMAIL}`,
    url: `https://admin.alturathkw.shop/?page=whatsapp-support&phone=${PHONE}`, eventId: 'whatsapp-support-wamid_1', tag: 'whatsapp-support-0123abcd' },
  { alertType: 'daily_summary', title: '🌙 ملخص اليوم', body: 'المبيعات: 1250.750 د.ك | الربح: 387.250 د.ك',
    url: '/', eventId: 'daily-summary-2026-12-12', tag: 'daily-summary' },
];
const SECRETS = [NAME, TEXT, EMAIL, '12.500', '1250.750', '387.250', '96551234567'];

describe('the real outgoing payloads', () => {
  for (const i of inputs) {
    it(`${i.alertType}: FCM data and APNs payload hide the sensitive inputs; ids and routes are identical`, () => {
      const visible = sanitizeAdminPushText(i.alertType, { title: i.title, body: i.body });
      const data = buildSmartAlertFcmData({ ...visible, alertType: i.alertType, eventId: i.eventId, notificationTag: i.tag, url: i.url, shouldRenotify: true, requireInteraction: true });
      const apns = buildApnsAdminPayload(visible.title, visible.body, { url: i.url, alertType: i.alertType, eventId: i.eventId });

      // Visible text: nothing sensitive at all.
      for (const text of [data.title, data.body, apns.aps.alert.title, apns.aps.alert.body]) {
        for (const secret of SECRETS) expect(text).not.toContain(secret);
      }
      // Every other key, serialised: nothing sensitive either, except the documented url exception (phone in the route).
      const { url, click_action, ...rest } = data as Record<string, string>;
      const { url: apnsUrl, ...apnsRest } = apns as Record<string, any>;
      for (const secret of SECRETS) {
        expect(JSON.stringify(rest)).not.toContain(secret);
        expect(JSON.stringify(apnsRest)).not.toContain(secret);
      }
      // Documented residual: only the support route carries the phone, so the tap opens the right chat.
      if (i.alertType !== 'whatsapp_support') {
        for (const secret of SECRETS) expect(JSON.stringify({ url, click_action, apnsUrl })).not.toContain(secret);
      } else {
        expect(url).toContain(PHONE);
      }
      // Identity of the event is untouched.
      expect(data.eventId).toBe(i.eventId);
      expect(data.parentEventId).toBe(i.eventId);
      expect(data.notificationTag).toBe(i.tag);
      expect(data.alertType).toBe(i.alertType);
      expect(data.url).toBe(i.url);
      expect(data.click_action).toBe(i.url);
      expect(apns.url).toBe(i.url);
      expect(apns.eventId).toBe(i.eventId);
      expect(apns.alertType).toBe(i.alertType);
      expect(apns.aps['thread-id']).toBe(i.alertType);
      expect(apns.aps.category).toBe('ADMIN_ALERT');
      // Old consumers: the service worker still finds every key it reads.
      for (const k of ['title', 'body', 'url', 'eventId', 'alertType', 'notificationTag', 'icon', 'badge', 'renotify', 'requireInteraction']) {
        expect(typeof (data as any)[k]).toBe('string');
      }
    });
  }

  it('the WhatsApp support tag and fallback event id are built from a hash, not the phone', () => {
    const fn = server.slice(server.indexOf('async function waSendHumanSupportPush'), server.indexOf('async function waSendHumanSupportPush') + 3000);
    expect(fn).toContain('const conversationKey = waHashText(isScopedIdentity ? phone : cleanPhone);');
    expect(fn).toContain('notificationTag: `whatsapp-support-${conversationKey}`');
    expect(fn).not.toMatch(/whatsapp-support-\$\{[^}]*cleanPhone/);
  });

  it('the dead new-order sender is gone and the sinks use the builders', () => {
    expect(server).not.toContain('sendNewOrderPushNotification');
    expect(server).toContain('data: buildSmartAlertFcmData({');
    expect(server).toContain('JSON.stringify(buildApnsAdminPayload(title, body, data))');
  });
});

describe('payment detail notifications', () => {
  for (const type of ['invoice_pending_immediate', 'invoice_pending_10min', 'payment_pending_10min', 'invoice_paid', 'payment_paid']) {
    it(`${type} retains the original text in both outgoing payloads`, () => {
      const original = originals[type];
      const visible = sanitizeAdminPushText(type, original);
      const url = '/?invoice=INV-90017';
      const fcm = buildSmartAlertFcmData({ ...visible, alertType: type, eventId: 'event-1', notificationTag: 'tag-1', url, shouldRenotify: true, requireInteraction: true });
      const apns = buildApnsAdminPayload(visible.title, visible.body, { alertType: type, eventId: 'event-1', url });
      expect({ title: fcm.title, body: fcm.body }).toEqual(original);
      expect(apns.aps.alert).toEqual(original);
      expect(fcm.url).toBe(url);
      expect(apns.url).toBe(url);
    });
  }
});
