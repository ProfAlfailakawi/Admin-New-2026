import React, { useEffect, useMemo, useRef, useState } from 'react';
import AdminMicroLoader from './ui/AdminMicroLoader';
import { motion } from 'motion/react';
import { AlertCircle, Bot, Brain, CheckCircle2, CircleAlert, CircleDot, Hourglass, KeyRound, ThumbsUp, Clock, CreditCard, FileText, Flame, Headphones, LifeBuoy, ListOrdered, Loader2, MessageCircle, Pencil, Plus, RadioTower, RefreshCw, Save, Search, Send, Smartphone, Sparkles, Star, Trash2, Truck, UserRound, X, Zap } from 'lucide-react';
import { DnaHubMap, DnaLive, DnaStatusHeader, DnaStepper, useChangeFlash, type DnaStep } from './dna/DnaKit';
import { cn } from '../lib/utils';
import type { AppState, Customer, Product } from '../types';
import { isPaidStatus } from '../lib/status-utils';
import { auth } from '../firebase';
import { humanMinutes } from '../lib/waitText';
import { latestConversationStamp, mergeConversationDelta } from '../utils/whatsappConversationsDelta';

// The WhatsApp console endpoints are protected server-side: customer phone numbers,
// conversation content, and "send as the business" must never be publicly reachable.
// Every console call therefore carries the signed-in admin/partner Firebase ID token.
async function waAuthFetch(input: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers || {});
  try {
    const token = await auth.currentUser?.getIdToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  } catch {
    // No token: the server replies 401 and the UI surfaces the message.
  }
  return fetch(input, { ...init, headers });
}

type Conversation = {
  id: string;
  phone: string;
  identityType?: 'phone' | 'business_scoped_user_id';
  customerName?: string;
  mode?: 'bot' | 'human' | string;
  status?: string;
  priority?: string;
  unreadCount?: number;
  lastMessageText?: string;
  lastInboundText?: string;
  lastOutboundText?: string;
  lastMessageDirection?: string;
  lastMessageAt?: string;
  tags?: string[];
  assignedTo?: string;
};

type ChatMessage = {
  id: string;
  direction: 'inbound' | 'outbound';
  text: string;
  type?: string;
  sentBy?: string;
  status?: string;
  createdAt?: string;
};

type QuickReply = { id: string; title: string; text: string };
type AutoReplyRule = {
  id: string;
  title: string;
  enabled?: boolean;
  priority?: number;
  keywords: string[];
  matchMode: 'any' | 'all' | 'exact';
  action: 'reply' | 'products' | 'human';
  response: string;
};
type SmartReply = { id: string; title: string; meta: string; text: string; tone: 'vip' | 'retention' | 'loyalty' | 'support'; score?: number };
type WhatsAppSupportInboxProps = { data?: Partial<AppState> | null };

const QUICK_REPLIES_STORAGE_KEY = 'alturath_whatsapp_quick_replies_v1';

const statusLabel = (c?: Conversation | null) => {
  if (!c) return '';
  if (c.status === 'closed') return 'مغلقة';
  if (c.status === 'needs_support') return 'تحتاج دعم';
  if (c.mode === 'human') return 'دعم مباشر';
  return 'البوت يعمل';
};

const formatTime = (value?: string) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kuwait',
    day: '2-digit', month: '2-digit', hour: 'numeric', minute: '2-digit', hour12: true
  }).format(d).replace(/\bAM\b/, 'ص').replace(/\bPM\b/, 'م');
};

const cleanPhone = (phone?: string) => String(phone || '').replace(/\D/g, '');


type ConversationActionState = {
  label: string;
  tone: 'danger' | 'warning' | 'success' | 'info' | 'muted';
  hint: string;
};

// At five conversations the tabs are decoration; at a hundred they are the whole
// screen. Each one carries its own count and colour so the eye lands on the queue
// that is actually waiting on a person, without reading a single row.
const WA_INBOX_TABS = [
  { id: 'all', label: 'الكل', activeClass: 'bg-slate-800', countClass: 'text-slate-500', hint: 'كل المحادثات' },
  { id: 'needs_support', label: 'دعم', activeClass: 'bg-rose-600', countClass: 'text-rose-600', hint: 'تنتظر رد موظف' },
  { id: 'human', label: 'يدوي', activeClass: 'bg-amber-500', countClass: 'text-amber-600', hint: 'موظف يتابعها والبوت متوقف' },
  { id: 'bot', label: 'بوت', activeClass: 'bg-emerald-600', countClass: 'text-emerald-600', hint: 'البوت يرد تلقائيًا' },
  { id: 'unread', label: 'جديد', activeClass: 'bg-indigo-600', countClass: 'text-indigo-600', hint: 'رسائل لم تُقرأ بعد' },
] as const;

type WaInboxTabId = typeof WA_INBOX_TABS[number]['id'];

function matchesTab(c: { status?: string; mode?: string; unreadCount?: number }, id: string) {
  if (id === 'all') return true;
  if (id === 'unread') return Number(c.unreadCount || 0) > 0;
  return c.status === id || c.mode === id;
}

type CustomerTemperature = {
  label: 'بارد' | 'مستعجل' | 'غاضب' | 'مميز';
  className: string;
  hint: string;
};

const getCustomerTemperature = (c?: Conversation | null): CustomerTemperature => {
  if (!c) return { label: 'بارد', className: 'bg-slate-100 text-slate-500 border border-slate-100', hint: 'لا توجد حرارة واضحة.' };
  const text = normalizeArabicSearch([c.lastMessageText, c.lastInboundText, c.priority, ...(Array.isArray(c.tags) ? c.tags : [])].filter(Boolean).join(' '));
  const hasAny = (words: string[]) => words.some((word) => text.includes(normalizeArabicSearch(word)));
  const unread = Number(c.unreadCount || 0);
  const needsHuman = c.status === 'needs_support' || c.mode === 'human';
  const vip = hasAny(['vip', 'مميز', 'ذهبي', 'كبار', 'دايم', 'دائم']) || String(c.priority || '').toLowerCase().includes('vip');
  const angry = hasAny(['زعل', 'غضب', 'غاضب', 'شكوى', 'سيء', 'حرام', 'تأخير', 'ما يصير', 'غلط', 'تعبت']);
  const urgent = needsHuman || unread > 0 || hasAny(['عاجل', 'ضروري', 'الحين', 'وين', 'توصيل', 'دفع', 'فاتورة']);
  if (angry) return { label: 'غاضب', className: 'bg-rose-50 text-rose-700 border border-rose-100', hint: 'في الرسالة نبرة غضب أو شكوى؛ يحتاج رد هادئ وسريع.' };
  if (vip) return { label: 'مميز', className: 'bg-amber-50 text-amber-700 border border-amber-100', hint: 'عميل مهم أو له إشارة تميّز؛ يستاهل متابعة راقية.' };
  if (urgent) return { label: 'مستعجل', className: 'bg-orange-50 text-orange-700 border border-orange-100', hint: 'محادثة فيها استعجال أو تحتاج تدخل.' };
  return { label: 'بارد', className: 'bg-slate-100 text-slate-500 border border-slate-100', hint: 'محادثة هادئة ولا تحتاج تصعيد الآن.' };
};

// المحادثة اللي ردّ عليها صاحب المطعم بنفسه خلال آخر ٣٠ دقيقة (من الجوال أو من هنا)
// «تحت معالجته» — فكل مؤشرات الاستعجال تسكت عنها، وترجع تنبّه إذا سكت عنها بعد النافذة.
const OWNER_ACTIVE_WINDOW_MS = 30 * 60 * 1000;
const isOwnerActivelyHandling = (c?: Conversation | null) => {
  const raw = (c as any)?.humanLastReplyAt;
  if (!raw) return false;
  const t = new Date(raw).getTime();
  return Number.isFinite(t) && Date.now() - t < OWNER_ACTIVE_WINDOW_MS;
};

const getConversationActionState = (c?: Conversation | null): ConversationActionState => {
  if (!c) return { label: '', tone: 'muted', hint: '' };
  const unread = Number(c.unreadCount || 0);
  const inboundLast = c.lastMessageDirection === 'inbound';
  const needsHuman = c.status === 'needs_support' || c.mode === 'human';
  if (c.status === 'closed') return { label: 'مغلقة', tone: 'muted', hint: 'تم إغلاق المحادثة.' };
  if (isOwnerActivelyHandling(c)) return { label: 'أنت تتولاها', tone: 'success', hint: 'رديت على العميل بنفسك قبل قليل — التنبيهات هادئة مؤقتاً وترجع تلقائياً إذا سكتّ عنها.' };
  if (needsHuman && (unread > 0 || inboundLast)) return { label: 'تحتاج رد', tone: 'danger', hint: 'آخر رسالة من العميل وتحتاج متابعة بشرية.' };
  if (needsHuman) return { label: 'قيد المتابعة', tone: 'warning', hint: 'المحادثة في الوضع اليدوي وتحت متابعة الموظف.' };
  if (c.lastMessageDirection === 'outbound') return { label: 'تم الرد تلقائيًا', tone: 'success', hint: 'آخر رد خرج من النظام/البوت ولا تحتاج تدخلًا الآن.' };
  if (unread > 0 || inboundLast) return { label: 'البوت يتعامل معها', tone: 'info', hint: 'المحادثة في وضع البوت، ولا تحتاج تدخلًا إلا إذا تحولت للدعم.' };
  return { label: 'طبيعية', tone: 'muted', hint: 'لا توجد متابعة مطلوبة حاليًا.' };
};

const actionStateClass = (tone: ConversationActionState['tone'], active = false) => {
  if (active) {
    if (tone === 'danger') return 'bg-rose-500 text-slate-800';
    if (tone === 'warning') return 'bg-amber-400 text-slate-950';
    if (tone === 'success') return 'bg-emerald-400 text-slate-950';
    if (tone === 'info') return 'bg-sky-400 text-slate-950';
    return 'bg-white/10 text-white';
  }
  if (tone === 'danger') return 'bg-rose-50 text-rose-700 border border-rose-100';
  if (tone === 'warning') return 'bg-amber-50 text-amber-700 border border-amber-100';
  if (tone === 'success') return 'bg-emerald-50 text-emerald-700 border border-emerald-100';
  if (tone === 'info') return 'bg-sky-50 text-sky-700 border border-sky-100';
  return 'bg-slate-100 text-slate-500 border border-slate-100';
};


const getConversationSlaInfo = (c?: Conversation | null, nowMs = Date.now()) => {
  const state = getConversationActionState(c);
  const waiting = state.label === 'تحتاج رد';
  if (!c || !waiting) return null;
  const base = c.lastMessageAt || '';
  const t = base ? new Date(base).getTime() : NaN;
  const minutes = Number.isFinite(t) ? Math.max(0, Math.floor((nowMs - t) / 60000)) : 0;
  const label = minutes < 1
    ? 'الآن'
    : minutes < 60
      ? `ينتظر ${minutes} د`
      : `ينتظر ${Math.floor(minutes / 60)} س ${minutes % 60} د`;
  const level = minutes >= 15 ? 'danger' : minutes >= 5 ? 'warning' : 'fresh';
  const hint = minutes >= 15
    ? 'تجاوز وقت الانتظار، يحتاج رد عاجل.'
    : minutes >= 5
      ? 'المحادثة تنتظر ردًا منذ عدة دقائق.'
      : 'محادثة جديدة تحتاج ردًا.';
  return { minutes, label, level, hint };
};

const slaClass = (level?: string, active = false) => {
  if (level === 'danger') return active ? 'bg-rose-500 text-white' : 'bg-rose-50 text-rose-700 border border-rose-100';
  if (level === 'warning') return active ? 'bg-amber-400 text-slate-950' : 'bg-amber-50 text-amber-700 border border-amber-100';
  return active ? 'bg-emerald-400 text-slate-950' : 'bg-emerald-50 text-emerald-700 border border-emerald-100';
};

type UrgentReplyKind = 'anger' | 'payment' | 'delivery' | 'waiting';

const urgentReplyInfo: Record<UrgentReplyKind, { label: string; className: string; reply: string; weight: number }> = {
  anger: {
    label: 'غضب',
    className: 'bg-rose-50 text-rose-700 border-rose-100',
    weight: 400,
    reply: 'حقك علينا، أنا استلمت الموضوع الآن وبراجع التفاصيل فورًا. عطيني دقيقة وأرجع لك بحل واضح.',
  },
  payment: {
    label: 'دفع',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-100',
    weight: 300,
    reply: 'حياك الله، أراجع حالة الدفع والفاتورة الآن. إذا الدفع تم، بنثبتها لك مباشرة ونحدث الطلب.',
  },
  delivery: {
    label: 'توصيل',
    className: 'bg-sky-50 text-sky-700 border-sky-100',
    weight: 200,
    reply: 'أبشر، أتابع حالة التوصيل الآن وأرجع لك بالتحديث الصحيح بأسرع وقت.',
  },
  waiting: {
    label: 'انتظار',
    className: 'bg-amber-50 text-amber-700 border-amber-100',
    weight: 100,
    reply: 'حياك الله، أنا معك الآن. شفت رسالتك وبراجعها لك فورًا.',
  },
};

const classifyUrgentReply = (c: Conversation, nowMs: number) => {
  // محادثة صاحبها قاعد يرد عليها بنفسه ما تدخل قوائم «العاجل» إطلاقاً.
  if (isOwnerActivelyHandling(c)) return null;
  const text = normalizeArabicSearch([c.lastMessageText, c.lastInboundText, c.priority, ...(Array.isArray(c.tags) ? c.tags : [])].filter(Boolean).join(' '));
  const hasAny = (words: string[]) => words.some((word) => text.includes(normalizeArabicSearch(word)));
  const sla = getConversationSlaInfo(c, nowMs);
  const unread = Number(c.unreadCount || 0);
  const inboundLast = c.lastMessageDirection === 'inbound';
  let kind: UrgentReplyKind | null = null;
  if (hasAny(['زعل', 'غضب', 'غاضب', 'مشكلة', 'شكوى', 'تأخير', 'حرام', 'سيء', 'غلط', 'ما يصير', 'تعبت'])) kind = 'anger';
  else if (hasAny(['دفع', 'فاتورة', 'مدفوع', 'كي نت', 'كي نت', 'knet', 'payment', 'paid', 'رابط'])) kind = 'payment';
  else if (hasAny(['توصيل', 'وصل', 'مندوب', 'عنوان', 'delivery', 'driver', 'تأخر الطلب'])) kind = 'delivery';
  else if (sla || unread > 0 || inboundLast) kind = 'waiting';
  if (!kind) return null;
  const lastAt = c.lastMessageAt ? new Date(c.lastMessageAt).getTime() : NaN;
  const waitingMinutes = Number.isFinite(lastAt) ? Math.max(0, Math.floor((nowMs - lastAt) / 60000)) : 0;
  return {
    conversation: c,
    kind,
    waitingMinutes,
    score: urgentReplyInfo[kind].weight + waitingMinutes + unread * 12 + (inboundLast ? 20 : 0),
  };
};

const DEFAULT_QUICK_REPLIES: QuickReply[] = [
  { id: 'welcome-elegant', title: 'ترحيب راقٍ', text: 'حياك الله في Alturath 🤍\nأنا معك الآن، شنو أقدر أساعدك فيه؟' },
  { id: 'ask-order-number', title: 'طلب رقم الطلب', text: 'ممكن ترسل لنا رقم الطلب أو الفاتورة، أو رقم الهاتف المسجل بالطلب؟ وسأراجع لك التفاصيل مباشرة.' },
  { id: 'ask-tracking-number', title: 'طلب رقم التتبع', text: 'أرسل رقم التتبع أو رقم الطلب، وسأتحقق لك من حالة الطلب والتوصيل.' },
  { id: 'payment-check', title: 'فحص الدفع', text: 'أرسل رقم الطلب أو الفاتورة، وأتأكد لك من حالة الدفع وهل تم تسجيله بالنظام.' },
  { id: 'payment-confirmed', title: 'تم الدفع', text: 'تم التأكد من حالة الدفع بنجاح ✅\nسنكمل متابعة طلبك ونبلغك بأي تحديث.' },
  { id: 'need-more-details', title: 'تفاصيل أكثر', text: 'ممكن توضح لنا المشكلة أكثر؟ وإذا عندك صورة أو لقطة شاشة أرسلها لنا حتى نساعدك بدقة.' },
  { id: 'order-followup', title: 'متابعة الطلب', text: 'تم استلام ملاحظتك، وجاري متابعة الطلب مع الفريق المختص. سنرجع لك بالتحديث بأقرب وقت.' },
  { id: 'delivery-followup', title: 'متابعة التوصيل', text: 'جاري التحقق من حالة التوصيل الآن. إذا عندك موقع أو وقت مناسب للاستلام أرسله لنا فضلاً.' },
  { id: 'product-inquiry', title: 'استفسار منتج', text: 'حياك الله، اكتب لنا اسم المنتج أو أرسل صورته، ونراجع لك توفره والتفاصيل.' },
  { id: 'price-availability', title: 'السعر والتوفر', text: 'سأراجع لك السعر والتوفر الآن، وأرجع لك بالتفاصيل قبل تأكيد الطلب.' },
  { id: 'apology-delay', title: 'اعتذار عن التأخير', text: 'نعتذر منك على التأخير، وحقك علينا. بنراجع الموضوع فورًا ونرجع لك بحل واضح.' },
  { id: 'escalated', title: 'تحويل للمختص', text: 'تم تحويل طلبك للقسم المختص، وسيتم التواصل معك أو تحديثك بأقرب وقت ممكن.' },
  { id: 'thanks-closing', title: 'إغلاق راقٍ', text: 'سعدنا بخدمتك 🤍\nإذا احتجت أي شيء لاحقًا، اكتب لنا في أي وقت وسنكون معك مباشرة.' },
  { id: 'business-hours', title: 'خارج الدوام', text: 'وصلتنا رسالتك، وسيتم التعامل معها في أقرب وقت خلال ساعات العمل. شكرًا لتفهمك 🤍' },
];


const pickBySeedLocal = (templates: string[], seed?: string) => {
  if (!templates.length) return '';
  const base = String(seed || '0').split('').reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return templates[base % templates.length];
};

const getFriendlyCustomerName = (name?: string) => {
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  if (!clean) return 'عميلنا العزيز';
  const parts = clean.split(' ');
  if (['بو', 'أبو', 'ابو', 'أم', 'ام'].includes(parts[0]) && parts[1]) return `${parts[0]} ${parts[1]}`;
  return parts[0] || 'عميلنا العزيز';
};

const phoneLooksSame = (a?: string, b?: string) => {
  const x = cleanPhone(a);
  const y = cleanPhone(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const xs = x.slice(-8);
  const ys = y.slice(-8);
  return xs.length >= 7 && xs === ys;
};

const invoiceBelongsToCustomer = (inv: any, customer?: Customer | null, phone?: string) => {
  if (!inv || inv.isDeleted) return false;
  if (customer?.id && String(inv.customerId || '') === String(customer.id)) return true;
  if (customer?.name && String(inv.customerName || '').trim() && String(inv.customerName || '').trim() === String(customer.name || '').trim()) return true;
  return phoneLooksSame(inv.customerPhone || inv.phone || inv.mobile || inv.whatsapp, phone || customer?.phone);
};

const orderBelongsToCustomer = (order: any, customer?: Customer | null, phone?: string) => {
  if (!order) return false;
  if (customer?.id && String(order.customerId || '') === String(customer.id)) return true;
  if (customer?.name && String(order.customerName || '').trim() && String(order.customerName || '').trim() === String(customer.name || '').trim()) return true;
  return phoneLooksSame(order.customerPhone || order.phone || order.mobile || order.whatsapp, phone || customer?.phone);
};

type CustomerInsight = {
  customer?: Customer | null;
  classification: string;
  actionLabel: string;
  smartAdvice: string;
  whatsappMessage: string;
  activePoints: number;
  ordersCount: number;
  totalSpent: number;
  daysSinceLastOrder: number;
  lastOrderDate?: Date | null;
  preemptiveMatch?: { productName?: string; dayOfWeekStr?: string; isTomorrow?: boolean } | null;
  riskLevel: 'preemptive' | 'critical' | 'warning' | 'safe';
};

const buildCustomerInsight = (data: Partial<AppState> | null | undefined, conversation?: Conversation | null): CustomerInsight | null => {
  if (!conversation || !data) return null;
  const phone = cleanPhone(conversation.phone || conversation.id);
  const customers = Array.isArray(data.customers) ? data.customers : [];
  const invoices = Array.isArray(data.invoices) ? data.invoices : [];
  const orders = Array.isArray(data.orders) ? data.orders : [];
  const products = Array.isArray(data.products) ? data.products : [];
  const normalizedName = normalizeArabicSearch(conversation.customerName || '');

  const customer = customers.find((c) => phoneLooksSame(c.phone, phone))
    || customers.find((c) => normalizedName && normalizeArabicSearch(c.name || '') === normalizedName)
    || null;

  if (!customer) return null;

  const customerInvoices = invoices.filter((inv: any) => invoiceBelongsToCustomer(inv, customer, phone));
  const customerOrders = orders.filter((order: any) => orderBelongsToCustomer(order, customer, phone));
  const paidInvoices = customerInvoices.filter((inv: any) => isPaidStatus(inv.paymentStatus) || isPaidStatus(inv.status) || inv.paymentStatus === undefined);
  const effectiveInvoices = paidInvoices.length ? paidInvoices : customerInvoices;

  const invoiceTotal = effectiveInvoices.reduce((acc: number, inv: any) => acc + Number(inv.totalAmount || 0), 0);
  const ordersCount = Math.max(Number(customer.totalOrders || 0), effectiveInvoices.length, customerOrders.length);
  const totalSpent = Math.max(Number(customer.totalSpent || 0), invoiceTotal);
  const totalDiscountReceived = effectiveInvoices.reduce((acc: number, inv: any) => acc + Number(inv.discount || 0), 0);

  const dates = [
    ...effectiveInvoices.map((inv: any) => inv.date).filter(Boolean),
    ...customerOrders.map((order: any) => order.date || order.createdAt).filter(Boolean),
    customer.lastOrderDate,
    customer.lastActive,
  ].filter(Boolean).map((value) => new Date(String(value))).filter((date) => !Number.isNaN(date.getTime()));
  const lastOrderDate = dates.length ? dates.sort((a, b) => b.getTime() - a.getTime())[0] : null;
  const daysSinceLastOrder = lastOrderDate ? Math.floor((Date.now() - lastOrderDate.getTime()) / 86400000) : 999;

  const isCouponHunter = totalDiscountReceived > (totalSpent * 0.15) && ordersCount > 2;
  const isLoyalWithoutDiscounts = totalDiscountReceived === 0 && ordersCount >= 3;
  let classification = 'عميل عابر';
  if (ordersCount >= 10 && totalSpent >= 300) classification = 'شريك التراث';
  else if (ordersCount >= 5 && totalSpent >= 150 && isLoyalWithoutDiscounts) classification = 'عاشق التراث';
  else if (ordersCount >= 4 && totalSpent >= 200 && daysSinceLastOrder <= 60) classification = 'عميل ذهبي';
  else if (isCouponHunter) classification = 'صياد العروض';
  else if (ordersCount === 1 && daysSinceLastOrder <= 30) classification = 'ضيف جديد';
  else if (daysSinceLastOrder <= 45 && ordersCount > 0) classification = 'عميل نشط';
  else if (daysSinceLastOrder > 45 && daysSinceLastOrder <= 90) classification = 'متباطئ';
  else if (daysSinceLastOrder > 90) classification = 'منقطع';

  const activePoints = Number(customer.loyaltyPoints ?? Math.floor(totalSpent));
  const namePart = getFriendlyCustomerName(customer.name || conversation.customerName);
  const seed = customer.id || customer.phone || customer.name || phone;

  const daysOfWeekAr = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  let preemptiveMatch: CustomerInsight['preemptiveMatch'] = null;
  const dayItemCounts: Record<string, { count: number; dayOfWeek: number; productId: string }> = {};
  effectiveInvoices.forEach((inv: any) => {
    const date = new Date(inv.date || Date.now());
    if (Number.isNaN(date.getTime())) return;
    const docDay = date.getDay();
    (inv.items || []).forEach((item: any) => {
      const productId = String(item.productId || '');
      if (!productId) return;
      const key = `${docDay}-${productId}`;
      if (!dayItemCounts[key]) dayItemCounts[key] = { count: 0, dayOfWeek: docDay, productId };
      dayItemCounts[key].count += Number(item.quantity || 1);
    });
  });
  Object.values(dayItemCounts).forEach((item) => {
    if (preemptiveMatch || item.count < 2) return;
    const product = (products as Product[]).find((p) => String(p.id) === String(item.productId));
    preemptiveMatch = {
      productName: product?.name,
      dayOfWeekStr: daysOfWeekAr[item.dayOfWeek],
      isTomorrow: (new Date().getDay() + 1) % 7 === item.dayOfWeek,
    };
  });

  let riskLevel: CustomerInsight['riskLevel'] = 'safe';
  if (preemptiveMatch) riskLevel = 'preemptive';
  else if (totalSpent > 500 && daysSinceLastOrder > 30) riskLevel = 'critical';
  else if (totalSpent > 200 && daysSinceLastOrder > 15) riskLevel = 'warning';

  let smartAdvice = 'رد مختصر حسب المحادثة الحالية.';
  let actionLabel = 'رد ذكي جاهز';
  let whatsappMessage = `حياك الله ${namePart} 🤍\nأنا معك الآن، أراجع رسالتك وأرد عليك بالتفاصيل المناسبة.`;

  if (preemptiveMatch) {
    const dayText = preemptiveMatch.isTomorrow ? 'باجر' : `يوم ${preemptiveMatch.dayOfWeekStr || 'قريب'}`;
    const productLine = preemptiveMatch.productName ? `طلبك المعتاد (${preemptiveMatch.productName}) حاضر.` : 'طلبك المعتاد واضح عندنا.';
    smartAdvice = 'نمط طلب متكرر؛ رد جاهز وقت الاستفسار.';
    actionLabel = 'موعد طلب معتاد';
    whatsappMessage = pickBySeedLocal([
      `يا هلا ${namePart}، تذكير بسيط قبل موعد طلبك المعتاد ${dayText}. ${productLine} إذا يناسبك نجهزه لك بكل سرور.`,
      `${namePart}، حياك الله. لاحظنا إن هذا الوقت يناسب طلبك المعتاد، ${productLine} ودنا نخدمك إذا لك خاطر.`,
      `يا هلا ${namePart}، طلبك المعتاد قريب من موعده. ${productLine} تحب نرتبه لك؟`,
    ], seed);
  } else if (classification === 'شريك التراث' || classification === 'عميل ذهبي') {
    smartAdvice = 'عميل مميز؛ رسالة تقدير قصيرة أفضل من الكلام الطويل.';
    actionLabel = classification === 'شريك التراث' ? 'شريك التراث' : 'عميل ذهبي';
    whatsappMessage = pickBySeedLocal([
      `هلا ${namePart}، لك مكانة خاصة عند التراث. رصيدك ${activePoints} نقطة، وجهزنا لك تقدير مناسب للطلب القادم.`,
      `${namePart}، طلباتك لها قيمة عندنا. عندك ${activePoints} نقطة ونبي نخدمك بتجربة أرتب.`,
      `يا هلا ${namePart}، رصيدك ${activePoints} نقطة. هذا تذكير تقدير لعميل نعتز فيه.`,
    ], seed);
  } else if (classification === 'عاشق التراث') {
    smartAdvice = 'ولاء واضح؛ كافئه برسالة تقدير لا خصم عشوائي.';
    actionLabel = 'تقدير الولاء';
    whatsappMessage = pickBySeedLocal([
      `${namePart}، ذوقك حاضر في سجل التراث. عندك ${activePoints} نقطة ونحب نكافئ استمرارك.`,
      `هلا ${namePart}، ولاؤك محل تقدير. رصيدك ${activePoints} نقطة، والطلب القادم له عناية خاصة.`,
      `${namePart}، حضورك المتكرر يسعدنا. جهزنا لك تقدير بسيط يليق فيك.`,
    ], seed);
  } else if (classification === 'صياد العروض') {
    smartAdvice = 'يفضل القيمة الواضحة؛ اجعل الرسالة مباشرة ومختصرة.';
    actionLabel = 'صياد العروض';
    whatsappMessage = pickBySeedLocal([
      `هلا ${namePart}، عندك فرصة ذكية للاستفادة من رصيدك ${activePoints} نقطة في الطلب القادم.`,
      `${namePart}، اخترنا لك تنبيه توفير مختصر يناسب سجل طلباتك. رصيدك ${activePoints} نقطة.`,
      `يا هلا ${namePart}، رصيدك ${activePoints} نقطة جاهز يساعدك في طلبك القادم.`,
    ], seed);
  } else if (classification === 'منقطع' || classification === 'متباطئ' || riskLevel === 'critical' || riskLevel === 'warning') {
    smartAdvice = 'فرصة استرجاع؛ رسالة دافئة بدون إلحاح.';
    actionLabel = classification === 'منقطع' ? 'فرصة استرجاع' : 'متباطئ';
    whatsappMessage = pickBySeedLocal([
      `هلا ${namePart}، لك فترة عن التراث. نحب نرجع نخدمك بطلب مرتب على ذوقك.`,
      `${namePart}، اشتقنا لطلبك. إذا ودك نرتب لك شي مناسب اليوم، حاضرين.`,
      `يا هلا ${namePart}، رجعتك تهمنا. عندك ${activePoints} نقطة ونقدر نجهز لك طلب سريع.`,
    ], seed);
  } else if (activePoints >= 250) {
    smartAdvice = 'رصيد عالي؛ شجعه على الاستفادة الآن.';
    actionLabel = 'استفادة الرصيد';
    whatsappMessage = pickBySeedLocal([
      `ما شاء الله ${namePart}، رصيدك ${activePoints} نقطة جاهز للاستفادة في الطلب القادم.`,
      `${namePart}، عندك رصيد ممتاز: ${activePoints} نقطة. نقدر نفعّله لك مع الطلب القادم.`,
      `هلا ${namePart}، نقاطك وصلت مستوى ممتاز. رصيدك ${activePoints} نقطة.`,
    ], seed);
  } else if (activePoints >= 150) {
    smartAdvice = 'قريب من مكافأة؛ حفزه بجملة واحدة.';
    actionLabel = 'تحفيز مختصر';
    whatsappMessage = pickBySeedLocal([
      `${namePart}، قربت من مكافأة أعلى. رصيدك الآن ${activePoints} نقطة.`,
      `هلا ${namePart}، باقي لك خطوة بسيطة وتفتح قيمة أفضل. رصيدك ${activePoints} نقطة.`,
      `${namePart}، نقاطك تتحرك بشكل ممتاز: ${activePoints} نقطة حالياً.`,
    ], seed);
  }

  return { customer, classification, actionLabel, smartAdvice, whatsappMessage, activePoints, ordersCount, totalSpent, daysSinceLastOrder, lastOrderDate, preemptiveMatch, riskLevel };
};

const getSmartRepliesForConversation = (c?: Conversation | null, data?: Partial<AppState> | null): SmartReply[] => {
  if (!c) return [];
  const tags = Array.isArray(c.tags) ? c.tags : [];
  const insight = buildCustomerInsight(data, c);
  const name = getFriendlyCustomerName(insight?.customer?.name || c.customerName);
  const textIndex = normalizeArabicSearch([c.customerName, c.lastMessageText, c.lastInboundText, c.priority, ...tags].filter(Boolean).join(' '));
  const replies: SmartReply[] = [];
  const hasAny = (words: string[]) => words.some((word) => textIndex.includes(normalizeArabicSearch(word)));

  if (insight) {
    const dayPart = insight.daysSinceLastOrder >= 900 ? 'لا يوجد طلب مؤكد' : `آخر طلب قبل ${insight.daysSinceLastOrder} يوم`;
    const statsPart = `${insight.ordersCount} طلب · ${Number(insight.totalSpent || 0).toFixed(3)} د.ك`;
    replies.push({
      id: `smart-customer-${insight.actionLabel}`,
      title: insight.actionLabel,
      meta: `${insight.classification} · ${dayPart} · ${statsPart}`,
      tone: insight.classification === 'شريك التراث' || insight.classification === 'عميل ذهبي' || insight.actionLabel === 'شريك التراث' ? 'vip' : insight.actionLabel.includes('استرجاع') || insight.classification === 'منقطع' || insight.classification === 'متباطئ' ? 'retention' : 'loyalty',
      score: 500,
      text: insight.whatsappMessage,
    });
  }

  if (hasAny(['دفع', 'فاتورة', 'مدفوع', 'كي نت', 'knet', 'payment', 'paid', 'رابط'])) {
    replies.push({ id: 'smart-payment-context', title: 'فحص الدفع', meta: 'استفسار دفع ظاهر في آخر رسالة', tone: 'support', score: 420, text: `حياك الله ${name}، أراجع حالة الدفع والفاتورة الآن. إذا الدفع تم، بنثبتها لك مباشرة ونحدث الطلب.` });
  }
  if (hasAny(['توصيل', 'وصل', 'مندوب', 'عنوان', 'delivery', 'driver', 'تأخر الطلب'])) {
    replies.push({ id: 'smart-delivery-context', title: 'متابعة التوصيل', meta: 'استفسار توصيل ظاهر في آخر رسالة', tone: 'support', score: 410, text: `أبشر ${name}، أتابع حالة التوصيل الآن وأرجع لك بالتحديث الصحيح بأسرع وقت.` });
  }
  if (hasAny(['متوفر', 'توفر', 'منتج', 'نفس طلبي', 'الجديد', 'سعر', 'كم'])) {
    replies.push({ id: 'smart-product-context', title: 'استفسار منتج', meta: 'رسالة العميل مرتبطة بتوفر أو منتج', tone: 'support', score: 390, text: `حياك الله ${name} 🤍\nأراجع لك التوفر والتفاصيل الآن، وإذا تحب أرتب لك الخيار الأنسب حسب طلباتك السابقة.` });
  }

  if (tags.includes('vip_absent') || textIndex.includes('vip') || textIndex.includes('عميل مميز')) {
    replies.push({ id: 'smart-vip-absent-context', title: 'عميل مميز غائب', meta: 'رد تقديري جاهز عند عودة العميل', tone: 'vip', score: 300, text: `يا هلا ${name} 🌿\nنورتنا من جديد، وجودك عندنا له تقدير خاص. أراجع لك التوفر الآن، وإذا تحب أرتب لك الطلب بأفضل خيار مناسب لك.` });
  }
  if (tags.includes('gold_customer') || textIndex.includes('ذهبي')) {
    replies.push({ id: 'smart-gold-context', title: 'عميل ذهبي', meta: 'رد ولاء مختصر وراقي', tone: 'loyalty', score: 290, text: `حياك الله ${name} 🤍\nأكيد، أراجع لك الطلب السابق والتوفر الحالي، وبما أنك من عملائنا المميزين بنرتب لك الاختيار الأنسب قبل التأكيد.` });
  }
  if (tags.includes('retention') || textIndex.includes('غائب')) {
    replies.push({ id: 'smart-retention-context', title: 'فرصة استرجاع', meta: 'رد لطيف لفتح طلب جديد', tone: 'retention', score: 280, text: `يا هلا ${name} 🌿\nعندنا اختيارات جديدة ومميزة، وأقدر أرشح لك الأنسب حسب طلباتك السابقة. اكتب لي شنو تفضل وأنا أجهز لك الخيارات.` });
  }

  if (!replies.length) {
    replies.push({
      id: 'smart-support-default',
      title: 'رد ذكي جاهز',
      meta: 'مناسب للمحادثة الحالية',
      tone: 'support',
      score: 1,
      text: `حياك الله ${name !== 'عميلنا العزيز' ? name : ''} 🤍\nأنا معك الآن، أراجع رسالتك وأرد عليك بالتفاصيل المناسبة بأقرب وقت.`.replace('  ', ' '),
    });
  }

  const seen = new Set<string>();
  return replies
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
    .filter((item) => {
      const key = `${item.title}::${item.text}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 4);
};

const normalizeArabicSearch = (value: string) => String(value || '')
  .toLowerCase()
  .replace(/[أإآا]/g, 'ا')
  .replace(/[ى]/g, 'ي')
  .replace(/[ة]/g, 'ه')
  .replace(/[ؤ]/g, 'و')
  .replace(/[ئ]/g, 'ي')
  .replace(/[ًٌٍَُِّْـ]/g, '')
  .trim();


const buildTemperatureTimeline = (messages: ChatMessage[], selected?: Conversation | null) => {
  const source = messages.length ? messages : selected ? [{ id: 'last', direction: (selected.lastMessageDirection === 'outbound' ? 'outbound' : 'inbound') as 'inbound' | 'outbound', text: selected.lastMessageText || selected.lastInboundText || '', createdAt: selected.lastMessageAt }] : [];
  const scoreMessage = (text: string, direction: string) => {
    const t = normalizeArabicSearch(text);
    let score = direction === 'inbound' ? 35 : 18;
    if (['زعل','غضب','غاضب','شكوى','تأخير','حرام','سيء','غلط','ما يصير','وين','تعبت'].some(w => t.includes(normalizeArabicSearch(w)))) score += 45;
    if (['عاجل','ضروري','الحين','دفع','فاتورة','مندوب','توصيل'].some(w => t.includes(normalizeArabicSearch(w)))) score += 25;
    if (direction === 'outbound' && ['حقك علينا','أبشر','أراجع','تم','شكرا','حياك'].some(w => t.includes(normalizeArabicSearch(w)))) score -= 18;
    return Math.max(5, Math.min(100, score));
  };
  const points = source.slice(-7).map((m: any, index) => ({
    id: m.id || `p-${index}`,
    label: formatTime(m.createdAt) || `#${index + 1}`,
    score: scoreMessage(m.text || '', m.direction || 'inbound'),
    direction: m.direction || 'inbound',
  }));
  const last = points[points.length - 1]?.score || 0;
  const prev = points[points.length - 2]?.score || last;
  const trend = last >= prev + 10 ? 'يتصاعد' : last <= prev - 10 ? 'يبرد' : 'ثابت';
  const alert = last >= 75 || (trend === 'يتصاعد' && last >= 60);
  return { points, trend, alert, last };
};

const createQuickReplyId = () => `qr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const loadSavedQuickReplies = (): QuickReply[] => {
  if (typeof window === 'undefined') return DEFAULT_QUICK_REPLIES;
  try {
    const raw = window.localStorage.getItem(QUICK_REPLIES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed) && parsed.length) {
      return parsed
        .filter((q) => q && typeof q.title === 'string' && typeof q.text === 'string')
        .map((q) => ({ id: String(q.id || createQuickReplyId()), title: q.title, text: q.text }));
    }
  } catch {}
  return DEFAULT_QUICK_REPLIES;
};

const saveQuickReplies = (items: QuickReply[]) => {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(QUICK_REPLIES_STORAGE_KEY, JSON.stringify(items)); } catch {}
};



export default function WhatsAppSupportInbox({ data = null }: WhatsAppSupportInboxProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedPhone, setSelectedPhone] = useState<string>('');
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [quickReplies, setQuickReplies] = useState<QuickReply[]>([]);
  const [managedQuickReplies, setManagedQuickReplies] = useState<QuickReply[]>(() => loadSavedQuickReplies());
  const [autoReplyRules, setAutoReplyRules] = useState<AutoReplyRule[]>([]);
  // The rules panel is 160 lines of configuration you touch once a month, and it sat
  // above the conversations you answer all day — so every reply started with a scroll
  // past it. These two tabs only choose what is on screen; nothing else changes.
  const [centerTab, setCenterTab] = useState<'chats' | 'rules' | 'texts' | 'ratings' | 'device'>('chats');
  const [ratings, setRatings] = useState<any>(null);
  const [ratingsBusy, setRatingsBusy] = useState(false);
  const [botTexts, setBotTexts] = useState<Array<{ key: string; label: string; hint: string; defaultText: string; value: string }>>([]);
  const [botTextEdits, setBotTextEdits] = useState<Record<string, string>>({});
  const [botTextsBusy, setBotTextsBusy] = useState(false);
  const [dataCheck, setDataCheck] = useState<{ loading: boolean; result: any }>({ loading: false, result: null });
  const [bridge, setBridge] = useState<any>(null);
  const [recovery, setRecovery] = useState<any>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [repairingBridge, setRepairingBridge] = useState(false);
  const [brainTest, setBrainTest] = useState<any>(null);
  const [brainTestBusy, setBrainTestBusy] = useState(false);
  // The banner waits for a fault to repeat before it appears — see the polling effect.
  const [bridgeFaultConfirmed, setBridgeFaultConfirmed] = useState(false);
  const badReadings = useRef(0);
  const [autoReplyEditorOpen, setAutoReplyEditorOpen] = useState(false);
  const [editingAutoReplyId, setEditingAutoReplyId] = useState<string | null>(null);
  const [autoReplyForm, setAutoReplyForm] = useState<AutoReplyRule>({
    id: '',
    title: '',
    enabled: true,
    priority: 100,
    keywords: [],
    matchMode: 'any',
    action: 'reply',
    response: '',
  });
  const [autoReplyKeywordsText, setAutoReplyKeywordsText] = useState('');
  const [autoReplyFormError, setAutoReplyFormError] = useState('');
  const [quickReplySearch, setQuickReplySearch] = useState('');
  const [activeSmartReplyId, setActiveSmartReplyId] = useState<string | null>(null);
  const [activeSmartReplySnapshot, setActiveSmartReplySnapshot] = useState<SmartReply | null>(null);
  const [quickReplyEditorOpen, setQuickReplyEditorOpen] = useState(false);
  const [editingQuickReplyId, setEditingQuickReplyId] = useState<string | null>(null);
  const [quickReplyForm, setQuickReplyForm] = useState({ title: '', text: '' });
  const [quickReplyFormError, setQuickReplyFormError] = useState('');
  const [replyText, setReplyText] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'needs_support' | 'human' | 'bot' | 'unread'>('all');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ type: 'info' | 'success' | 'error'; text: string } | null>(null);
  const [slaNowMs, setSlaNowMs] = useState(() => Date.now());
  const endRef = useRef<HTMLDivElement | null>(null);
  const quickReplyEditorRef = useRef<HTMLDivElement | null>(null);
  const quickReplyTitleInputRef = useRef<HTMLInputElement | null>(null);
  const autoReplyEditorRef = useRef<HTMLDivElement | null>(null);
  const deepLinkConsumedRef = useRef(false);
  const conversationsSyncRef = useRef('');

  const showNotice = (type: 'info' | 'success' | 'error', text: string) => {
    setNotice({ type, text });
    window.setTimeout(() => setNotice((current) => current?.text === text ? null : current), 3200);
  };

  // `delta` asks only for conversations that changed since the last sync (one Firestore
  // read when nothing did); a full load refreshes everything and re-anchors the sync point.
  const loadConversations = async (silent = false, delta = false) => {
    try {
      if (!silent) setLoading(true);
      const since = delta ? conversationsSyncRef.current : '';
      const url = since
        ? `/api/whatsapp/conversations?limit=80&since=${encodeURIComponent(since)}`
        : '/api/whatsapp/conversations?limit=80';
      const res = await waAuthFetch(url, { cache: 'no-store' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تحميل المحادثات');
      const incoming = (json.conversations || []) as any[];
      if (since && json.delta) {
        setConversations((prev) => mergeConversationDelta(prev as any[], incoming, 80) as any);
        const stamp = latestConversationStamp(incoming);
        if (stamp > conversationsSyncRef.current) conversationsSyncRef.current = stamp;
      } else {
        setConversations(incoming as any);
        conversationsSyncRef.current = latestConversationStamp(incoming);
      }
      setError('');
    } catch (e: any) {
      // A background refresh that fails must not blank a list the user is reading.
      if (!silent) setConversations([]);
      setError(e?.message || 'تعذر الاتصال بخدمة واتساب');
    } finally {
      setLoading(false);
    }
  };

  const loadMessages = async (phone: string, scrollToEnd = false) => {
    if (!phone) return;
    try {
      const res = await waAuthFetch(`/api/whatsapp/conversations/${encodeURIComponent(phone.startsWith('bsuid:') ? phone : cleanPhone(phone))}/messages`, { cache: 'no-store' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تحميل الرسائل');
      setSelected(json.conversation || null);
      setMessages(json.messages || []);
      setQuickReplies(json.quickReplies || []);
      void waAuthFetch(`/api/whatsapp/conversations/${encodeURIComponent(phone.startsWith('bsuid:') ? phone : cleanPhone(phone))}/read`, { method: 'POST' }).catch(() => {});
      if (scrollToEnd) setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' }), 20);
    } catch (e: any) {
      setError(e?.message || 'تعذر تحميل المحادثة');
    }
  };

  const loadAutoReplyRules = async () => {
    try {
      const res = await waAuthFetch('/api/whatsapp/auto-replies', { cache: 'no-store' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تحميل قواعد الرد التلقائي');
      setAutoReplyRules(json.rules || []);
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر تحميل قواعد الرد التلقائي');
    }
  };

  // Installs the starter rule pack. Rules the owner already has are skipped, never overwritten.
  const seedDefaultAutoReplyRules = async () => {
    try {
      const res = await waAuthFetch('/api/whatsapp/auto-replies/seed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تركيب القواعد الجاهزة');
      showNotice(
        'success',
        `تم تركيب ${json.created} قاعدة جاهزة${json.skipped ? ` · ${json.skipped} موجودة عندك وما تغيّرت` : ''}`,
      );
      await loadAutoReplyRules();
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر تركيب القواعد الجاهزة');
    }
  };

  // "اكتب منيو" answering with a bare link and a phone lookup finding nothing are one
  // fault wearing two masks: the bot cannot read the product list. This asks the server
  // what it can actually see, so the answer is a number instead of a theory.
  // Every fixed sentence the bot says, editable in place. Saving writes the whole
  // set; blanks fall back to the built-in default, so clearing a box is always safe.
  const loadBotTexts = async () => {
    setBotTextsBusy(true);
    try {
      const res = await waAuthFetch('/api/whatsapp/bot-texts');
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تحميل نصوص البوت');
      setBotTexts(json.texts || []);
      setBotTextEdits({});
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر تحميل نصوص البوت');
    } finally {
      setBotTextsBusy(false);
    }
  };

  const saveBotTexts = async () => {
    setBotTextsBusy(true);
    try {
      const values: Record<string, string> = {};
      for (const t of botTexts) values[t.key] = botTextEdits[t.key] ?? t.value;
      const res = await waAuthFetch('/api/whatsapp/bot-texts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر حفظ النصوص');
      showNotice('success', 'انحفظت النصوص — البوت بيستخدمها خلال دقيقة');
      await loadBotTexts();
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر حفظ النصوص');
    } finally {
      setBotTextsBusy(false);
    }
  };

  const loadRatings = async () => {
    setRatingsBusy(true);
    try {
      const res = await waAuthFetch('/api/whatsapp/ratings?days=30');
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تحميل التقييمات');
      setRatings(json);
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر تحميل التقييمات');
    } finally {
      setRatingsBusy(false);
    }
  };

  useEffect(() => {
    if (centerTab === 'texts' && !botTexts.length && !botTextsBusy) loadBotTexts();
    if (centerTab === 'ratings' && !ratings && !ratingsBusy) loadRatings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerTab]);

  const [restartingBridge, setRestartingBridge] = useState(false);
  // One click replaces the old "SSH into the VM" ritual: the flag rides back on the
  // bridge's next heartbeat (≤30s) and the Mac's launchd supervisor starts it fresh.
  const restartBridge = async () => {
    if (restartingBridge) return;
    setRestartingBridge(true);
    try {
      const res = await waAuthFetch('/api/whatsapp/restart-bridge', { method: 'POST' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر طلب إعادة التشغيل');
      showNotice('success', 'انطلب إعادة التشغيل — خلال دقيقة يرجع الجهاز، وبعدها بدقيقتين يكون جاهزًا يرد');
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر طلب إعادة التشغيل');
    } finally {
      setRestartingBridge(false);
    }
  };

  const [relinkingBridge, setRelinkingBridge] = useState(false);
  // Deliberately destructive: drops the WhatsApp session so a fresh QR is issued. Used
  // when the link is misbehaving but not yet broken enough to ask for a scan on its own.
  const relinkBridge = async () => {
    if (relinkingBridge) return;
    if (!window.confirm('سيتم فصل جلسة واتساب وطلب رمز QR جديد. البوت يتوقف حتى تمسح الرمز. متأكد؟')) return;
    setRelinkingBridge(true);
    try {
      const res = await waAuthFetch('/api/whatsapp/relink-bridge', { method: 'POST' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر طلب إعادة الربط');
      showNotice('success', 'انطلبت إعادة الربط — الرمز يظهر هنا خلال دقيقة تقريبًا');
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر طلب إعادة الربط');
    } finally {
      setRelinkingBridge(false);
    }
  };

  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingPhoneInput, setPairingPhoneInput] = useState('');
  // The alternative to scanning: WhatsApp issues an 8-character code that is typed into
  // the restaurant phone. Needed when the console is open on that same phone, where a QR
  // on its own screen cannot be scanned. The code arrives on the next status check.
  const requestPairingCode = async () => {
    if (pairingBusy) return;
    setPairingBusy(true);
    try {
      const phone = pairingPhoneInput.replace(/\D/g, '');
      const res = await waAuthFetch('/api/whatsapp/pair-by-phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(phone ? { phone } : {}),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.message || json.error || 'تعذر طلب رمز الربط');
      showNotice('success', json.note || 'يظهر رمز الربط هنا خلال نصف دقيقة تقريبًا');
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر طلب رمز الربط');
    } finally {
      setPairingBusy(false);
    }
  };

  const runDataCheck = async () => {
    setDataCheck({ loading: true, result: null });
    try {
      const res = await waAuthFetch('/api/whatsapp/diagnostics');
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر فحص البيانات');
      setDataCheck({ loading: false, result: json });
      const menuOk = Number(json?.visibleToBot?.productsShownInMenu || 0) > 0;
      showNotice(
        menuOk ? 'success' : 'error',
        menuOk
          ? `البوت يشوف ${json.visibleToBot.productsShownInMenu} صنف — المنيو سليم`
          : 'البوت لا يرى أي منتج — هذا سبب عطل المنيو',
      );
    } catch (e: any) {
      setDataCheck({ loading: false, result: null });
      showNotice('error', e?.message || 'تعذر فحص البيانات');
    }
  };

  const loadRecoveryCenter = async (announce = false) => {
    if (recoveryBusy) return;
    setRecoveryBusy(true);
    try {
      const res = await waAuthFetch('/api/whatsapp/recovery-center', { cache: 'no-store' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تشخيص الواتساب');
      setRecovery(json);
      setBrainTest(json.bot?.tests ? {
        ok: json.bot.ok,
        passed: json.bot.testsPassed,
        total: json.bot.testsTotal,
        checks: json.bot.tests,
      } : null);
      if (json.bridge) setBridge({ ...json.bridge, transport: json.transport });
      if (announce) {
        showNotice(
          json.diagnosis?.severity === 'ok' ? 'success'
            : json.diagnosis?.severity === 'critical' ? 'error' : 'info',
          json.diagnosis?.title || 'اكتمل التشخيص',
        );
      }
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر تشخيص الواتساب');
    } finally {
      setRecoveryBusy(false);
    }
  };

  const autoRepairBridge = async () => {
    if (repairingBridge) return;
    setRepairingBridge(true);
    try {
      const res = await waAuthFetch('/api/whatsapp/auto-repair', { method: 'POST' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تشغيل الإصلاح التلقائي');
      showNotice(json.queued ? 'success' : json.action === 'relink' ? 'info' : 'success', json.note || 'تم فحص الإصلاح');
      await loadRecoveryCenter(false);
      // The restart flag is picked up on a heartbeat, then the supervised service
      // returns. Refresh twice so the owner sees "قيد التنفيذ" and then the result
      // without reloading the whole dashboard.
      window.setTimeout(() => { void loadRecoveryCenter(false); }, 15000);
      window.setTimeout(() => { void loadRecoveryCenter(false); }, 45000);
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر تشغيل الإصلاح التلقائي');
    } finally {
      setRepairingBridge(false);
    }
  };

  const runBotBrainSelfTest = async () => {
    if (brainTestBusy) return;
    setBrainTestBusy(true);
    try {
      const res = await waAuthFetch('/api/whatsapp/bot-self-test', { method: 'POST' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر اختبار مخ البوت');
      setBrainTest(json.brain);
      showNotice(
        json.brain?.ok ? 'success' : 'error',
        json.brain?.ok
          ? `مخ البوت سليم — نجح ${json.brain.passed}/${json.brain.total} ولم تُرسل رسالة لأحد`
          : `فشل ${Number(json.brain?.total || 0) - Number(json.brain?.passed || 0)} من اختبارات مخ البوت`,
      );
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر اختبار مخ البوت');
    } finally {
      setBrainTestBusy(false);
    }
  };

  useEffect(() => {
    if (centerTab === 'device' && !recovery && !recoveryBusy) void loadRecoveryCenter(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerTab]);

  // The bot can queue a perfect reply and still deliver nothing if the bridge is down —
  // that failure is silent by nature, so the console has to say it out loud.
  //
  // Polling every 60s lagged badly on recovery: the bridge heartbeats every 30s, so a
  // device that came back could sit behind a red "متوقف" banner for up to a minute, and
  // only a page reload cleared it. Checking every 15s, plus immediately on returning to
  // the tab, makes the banner follow reality instead of a stale snapshot.
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const res = await waAuthFetch('/api/whatsapp/bridge-status');
        const json = await res.json();
        if (!alive || !json?.success) return;
        setBridge({ ...json.bridge, transport: json.transport });
        // A healthy reading clears the alarm at once; a bad one has to repeat before it
        // is believed. Recovery stays instant, false alarms never reach the screen.
        if (json.bridge?.connected === false) {
          badReadings.current += 1;
          if (badReadings.current >= 2) setBridgeFaultConfirmed(true);
        } else {
          badReadings.current = 0;
          setBridgeFaultConfirmed(false);
        }
      } catch {
        // A failed check is not proof the bridge is down; leave the last known state.
      }
    };
    check();
    const timer = window.setInterval(() => { if (!document.hidden) check(); }, 15000);
    // Coming back to the tab is exactly when a stale banner is most visible.
    const onVisible = () => { if (!document.hidden) check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // Polling a hidden tab is spend with no reader: a console left open in a background
  // tab all day was billing ~72k Firestore reads for a screen nobody was looking at.
  // While visible, the cadence is unchanged; on return we refresh once so the first
  // thing you see is current, never stale.
  useEffect(() => {
    loadConversations();
    loadAutoReplyRules();
    let timer = 0;
    let tick = 0;
    // Every 15s ask only for what changed; every 10 minutes (40 ticks) do one full refresh
    // so edits that do not move lastMessageAt (read marks, mode changes) still appear.
    const start = () => {
      if (timer) return;
      timer = window.setInterval(() => {
        tick += 1;
        if (tick % 40 === 0) void loadConversations(true);
        else void loadConversations(true, true);
      }, 15000);
    };
    const stop = () => { if (timer) { window.clearInterval(timer); timer = 0; } };
    const onVisibility = () => {
      if (document.hidden) { stop(); return; }
      loadConversations(true);
      start();
    };
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { stop(); document.removeEventListener('visibilitychange', onVisibility); };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setSlaNowMs(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    saveQuickReplies(managedQuickReplies);
  }, [managedQuickReplies]);

  // A tapped notification only ever announces itself here — it never opens the chat and
  // never changes the current filter. Before, the saved link was read but never cleared,
  // so it re-opened the same conversation on every single visit; the owner asked for a
  // notice and nothing more. Which chat to open stays their decision.
  useEffect(() => {
    if (deepLinkConsumedRef.current || !conversations.length) return;
    try {
      const raw = sessionStorage.getItem('adminPushDeepLink');
      if (!raw) return;
      const saved = JSON.parse(raw || 'null');
      if (saved?.page !== 'whatsapp-support') return;

      // Consumed once, always cleared — it can never fire a second time.
      deepLinkConsumedRef.current = true;
      sessionStorage.removeItem('adminPushDeepLink');

      const phone = cleanPhone(saved?.phone);
      showNotice('info', phone
        ? `عندك محادثة تحتاج متابعة تنتهي بـ${phone.slice(-4)} — افتحها وقت ما تحب.`
        : 'عندك محادثة تحتاج متابعة في قائمة الدعم.');
    } catch {}
  }, [conversations]);

  // Same rule for the open thread: a conversation nobody is watching does not need to
  // be re-fetched every second. Coming back refreshes it before the timer restarts.
  useEffect(() => {
    if (!selectedPhone) return;
    loadMessages(selectedPhone, true);
    let timer = 0;
    const start = () => { if (!timer) timer = window.setInterval(() => loadMessages(selectedPhone, false), 5000); };
    const stop = () => { if (timer) { window.clearInterval(timer); timer = 0; } };
    const onVisibility = () => {
      if (document.hidden) { stop(); return; }
      loadMessages(selectedPhone, false);
      start();
    };
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { stop(); document.removeEventListener('visibilitychange', onVisibility); };
  }, [selectedPhone]);

  useEffect(() => {
    setActiveSmartReplyId(null);
    setActiveSmartReplySnapshot(null);
  }, [selectedPhone]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversations.filter((c) => {
      const matchesSearch = !q || [c.phone, c.customerName, c.lastMessageText, c.lastInboundText].filter(Boolean).join(' ').toLowerCase().includes(q);
      return matchesTab(c, filter) && matchesSearch;
    });
  }, [conversations, query, filter]);

  // Same predicate the list uses, so a tab's badge can never disagree with the
  // number of rows it opens. Counts ignore the search box on purpose: they answer
  // "where is the work?", which must not move while you type.
  const tabCounts = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const tab of WA_INBOX_TABS) totals[tab.id] = conversations.filter((c) => matchesTab(c, tab.id)).length;
    return totals;
  }, [conversations]);

  const counts = useMemo(() => ({
    all: conversations.length,
    support: conversations.filter(c => c.status === 'needs_support' || c.mode === 'human').length,
    unread: conversations.reduce((sum, c) => sum + (Number(c.unreadCount || 0) > 0 ? 1 : 0), 0),
    needsReply: conversations.filter(c => Boolean(getConversationSlaInfo(c, slaNowMs))).length,
  }), [conversations, slaNowMs]);

  const selectedActionState = useMemo(() => getConversationActionState(selected), [selected]);
  const selectedTemperature = useMemo(() => getCustomerTemperature(selected), [selected]);
  const selectedSlaInfo = useMemo(() => getConversationSlaInfo(selected, slaNowMs), [selected, slaNowMs]);
  const selectedSmartReplies = useMemo(() => getSmartRepliesForConversation(selected, data), [selected, data]);
  const selectedTempTimeline = useMemo(() => buildTemperatureTimeline(messages, selected), [messages, selected]);
  const activeSmartReply = activeSmartReplySnapshot;
  const urgentReplies = useMemo(() => (
    conversations
      .map((c) => classifyUrgentReply(c, slaNowMs))
      .filter(Boolean)
      .sort((a: any, b: any) => b.score - a.score)
      .slice(0, 6)
  ), [conversations, slaNowMs]);
  const operationLane = useMemo(() => {
    const items = conversations
      .map((c) => classifyUrgentReply(c, slaNowMs))
      .filter(Boolean) as any[];
    const base: Record<UrgentReplyKind, { count: number; maxWait: number }> = {
      anger: { count: 0, maxWait: 0 },
      payment: { count: 0, maxWait: 0 },
      delivery: { count: 0, maxWait: 0 },
      waiting: { count: 0, maxWait: 0 },
    };
    items.forEach((item) => {
      base[item.kind as UrgentReplyKind].count += 1;
      base[item.kind as UrgentReplyKind].maxWait = Math.max(base[item.kind as UrgentReplyKind].maxWait, item.waitingMinutes || 0);
    });
    return base;
  }, [conversations, slaNowMs]);
  const topSmartDecision = useMemo(() => {
    const item = urgentReplies[0] as any;
    if (!item) return null;
    const info = urgentReplyInfo[item.kind as UrgentReplyKind];
    const conversation = item.conversation as Conversation;
    const customer = conversation.customerName || conversation.phone || 'عميل واتساب';
    const waitText = item.waitingMinutes > 0 ? `ينتظر ${humanMinutes(item.waitingMinutes)}` : 'وصل الآن';
    return {
      item,
      info,
      customer,
      waitText,
      reason: `${info.label} · ${waitText} · ${Number(conversation.unreadCount || 0)} غير مقروء`,
      reply: info.reply,
    };
  }, [urgentReplies]);

  const whatsappCommandPulse = useMemo(() => {
    const urgentTotal = Object.values(operationLane).reduce((sum, lane) => sum + lane.count, 0);
    const maxWait = Math.max(...Object.values(operationLane).map((lane) => lane.maxWait || 0), 0);
    const hottestLane = (Object.entries(operationLane) as Array<[UrgentReplyKind, { count: number; maxWait: number }]>)
      .sort((a, b) => (b[1].count * 100 + b[1].maxWait) - (a[1].count * 100 + a[1].maxWait))[0];
    const laneInfo = hottestLane ? urgentReplyInfo[hottestLane[0]] : null;
    const health =
      operationLane.anger.count > 0 || maxWait >= 15 ? 'خطر خدمة' :
      urgentTotal > 0 ? 'نبض نشط' :
      'هادئ ومرتب';
    const move =
      topSmartDecision ? `ابدأ بـ ${topSmartDecision.customer}: ${topSmartDecision.info.label}` :
      counts.support > 0 ? 'راجع محادثات الدعم اليدوي' :
      counts.unread > 0 ? 'صفّر غير المقروء' :
      'النظام تحت السيطرة الآن';
    return {
      health,
      urgentTotal,
      maxWait,
      laneLabel: laneInfo?.label || 'لا يوجد',
      move,
      tone: operationLane.anger.count > 0 || maxWait >= 15 ? 'danger' : urgentTotal > 0 ? 'active' : 'calm',
    };
  }, [operationLane, topSmartDecision, counts.support, counts.unread]);

  // One-time hub highlight when the urgent total really rises (replaces the endless flow while urgent).
  const urgentRose = useChangeFlash(whatsappCommandPulse.urgentTotal, { ms: 1800, when: (a, b) => b > a });
  // Bridge status as the stepper's play key: the journey halo plays once per status, not on every refresh.
  const bridgePlayKey = bridge ? `wa-bridge:${bridge.reason || 'ok'}:${bridge.connected ? 1 : 0}` : 'wa-bridge:none';

  // Bridge health drawn as one path: device -> bridge -> queue -> bot (presentation only).
  const bridgeHealthSteps: DnaStep[] = (() => {
    const reason = bridge?.reason;
    const seenText = bridge ? `آخر نبضة قبل ${humanMinutes(bridge.minutesSinceSeen)}` : 'لا توجد بيانات';
    const pending = recovery?.queue?.pending;
    const stuck = Number(recovery?.queue?.stuckProcessing || 0);
    const bot = recovery?.bot;
    const deviceState: DnaStep['state'] = !bridge ? 'pending'
      : reason === 'never_seen' || reason === 'needs_auth' ? 'blocked'
      : 'done';
    const bridgeState: DnaStep['state'] = !bridge ? 'pending'
      : bridge.connected ? 'done'
      : reason === 'starting' ? 'current'
      : 'blocked';
    const queueState: DnaStep['state'] = !bridge ? 'pending'
      : reason === 'queue_stuck' || stuck > 0 ? 'blocked'
      : bridge.connected ? 'done' : 'pending';
    const botState: DnaStep['state'] = !bot ? 'pending'
      : Number(bot.testsPassed) >= Number(bot.testsTotal) ? 'done' : 'returned';
    return [
      { key: 'device', label: 'الجهاز', state: deviceState, icon: <Smartphone />, title: reason === 'needs_auth' ? 'يحتاج مسح رمز QR' : reason === 'never_seen' ? 'ما وصلت أي نبضة' : seenText },
      { key: 'bridge', label: 'الجسر', state: bridgeState, icon: <RadioTower />, title: seenText, badge: bridge && !bridge.connected ? humanMinutes(bridge.minutesSinceSeen) : undefined },
      { key: 'queue', label: 'الطابور', state: queueState, icon: <ListOrdered />, title: `بانتظار الإرسال ${pending ?? '—'} · عالق ${recovery?.queue?.stuckProcessing ?? '—'} · فشل ${bridge?.pollFailures ?? 0}`, badge: pending ? pending : undefined },
      { key: 'bot', label: 'البوت', state: botState, icon: <Bot />, title: bot ? `اختبار المخ ${bot.testsPassed}/${bot.testsTotal}` : 'اختبار المخ —', badge: bot ? `${bot.testsPassed}/${bot.testsTotal}` : undefined },
    ];
  })();

  const availableQuickReplies = useMemo(() => {
    const merged = [...managedQuickReplies, ...quickReplies];
    const seen = new Set<string>();
    return merged.filter((q) => {
      const key = `${q.title}::${q.text}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [managedQuickReplies, quickReplies]);

  const filteredQuickReplies = useMemo(() => {
    const q = normalizeArabicSearch(quickReplySearch);
    if (!q) return availableQuickReplies;
    return availableQuickReplies.filter((item) => normalizeArabicSearch(`${item.title} ${item.text}`).includes(q));
  }, [availableQuickReplies, quickReplySearch]);

  const startNewQuickReply = () => {
    setEditingQuickReplyId(null);
    setQuickReplyForm({ title: '', text: '' });
    setQuickReplyFormError('');
    setQuickReplyEditorOpen(true);
    window.setTimeout(() => {
      quickReplyEditorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      quickReplyTitleInputRef.current?.focus();
    }, 60);
  };

  const startEditQuickReply = (item: QuickReply) => {
    setEditingQuickReplyId(item.id);
    setQuickReplyForm({ title: item.title, text: item.text });
    setQuickReplyFormError('');
    setQuickReplyEditorOpen(true);
    window.setTimeout(() => {
      quickReplyEditorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      quickReplyTitleInputRef.current?.focus();
    }, 60);
  };

  const saveQuickReplyFromForm = () => {
    const title = quickReplyForm.title.trim();
    const text = quickReplyForm.text.trim();
    if (!title && !text) {
      setQuickReplyFormError('اكتب اسم الرد ونص الرد أولًا.');
      showNotice('error', 'اكتب اسم الرد ونص الرد أولًا.');
      return;
    }
    if (!title) {
      setQuickReplyFormError('اكتب اسم زر الرد السريع أولًا.');
      showNotice('error', 'اكتب اسم زر الرد السريع أولًا.');
      return;
    }
    if (!text) {
      setQuickReplyFormError('اكتب نص الرد السريع أولًا.');
      showNotice('error', 'اكتب نص الرد السريع أولًا.');
      return;
    }
    setQuickReplyFormError('');
    if (editingQuickReplyId) {
      setManagedQuickReplies((prev) => {
        const exists = prev.some((item) => item.id === editingQuickReplyId);
        if (exists) return prev.map((item) => item.id === editingQuickReplyId ? { ...item, title, text } : item);
        return [{ id: editingQuickReplyId, title, text }, ...prev];
      });
      showNotice('success', 'تم تعديل الرد السريع.');
    } else {
      setManagedQuickReplies((prev) => [{ id: createQuickReplyId(), title, text }, ...prev]);
      showNotice('success', 'تم إضافة الرد السريع.');
    }
    setQuickReplyEditorOpen(false);
    setEditingQuickReplyId(null);
    setQuickReplyForm({ title: '', text: '' });
    setQuickReplyFormError('');
  };

  const deleteQuickReply = (item: QuickReply) => {
    const title = String(item.title || 'هذا الرد').trim();
    const confirmed = typeof window === 'undefined' ? true : window.confirm(`هل تريد حذف الرد السريع: ${title}؟`);
    if (!confirmed) {
      showNotice('info', 'تم إلغاء حذف الرد السريع.');
      return;
    }
    setManagedQuickReplies((prev) => {
      const exists = prev.some((q) => q.id === item.id);
      if (exists) return prev.filter((q) => q.id !== item.id);
      return prev.filter((q) => `${q.title}::${q.text}` !== `${item.title}::${item.text}`);
    });
    showNotice('success', 'تم حذف الرد السريع.');
  };

  const resetAutoReplyForm = () => {
    setEditingAutoReplyId(null);
    setAutoReplyForm({
      id: '',
      title: '',
      enabled: true,
      priority: 100,
      keywords: [],
      matchMode: 'any',
      action: 'reply',
      response: '',
    });
    setAutoReplyKeywordsText('');
    setAutoReplyFormError('');
  };

  const startNewAutoReply = () => {
    resetAutoReplyForm();
    setAutoReplyEditorOpen(true);
    window.setTimeout(() => autoReplyEditorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
  };

  const startEditAutoReply = (rule: AutoReplyRule) => {
    setEditingAutoReplyId(rule.id);
    setAutoReplyForm({ ...rule, keywords: Array.isArray(rule.keywords) ? rule.keywords : [] });
    setAutoReplyKeywordsText((Array.isArray(rule.keywords) ? rule.keywords : []).join('\n'));
    setAutoReplyFormError('');
    setAutoReplyEditorOpen(true);
    window.setTimeout(() => autoReplyEditorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
  };

  const saveAutoReplyRule = async () => {
    const title = autoReplyForm.title.trim();
    const response = autoReplyForm.response.trim();
    const keywords = autoReplyKeywordsText.split(/[\n,،]+/).map((item) => item.trim()).filter(Boolean);
    if (!title || !keywords.length || (autoReplyForm.action !== 'products' && !response)) {
      const message = autoReplyForm.action === 'products'
        ? 'اكتب اسم القاعدة والكلمات المفتاحية.'
        : 'اكتب اسم القاعدة والكلمات المفتاحية ونص الرد.';
      setAutoReplyFormError(message);
      showNotice('error', message);
      return;
    }
    try {
      const res = await waAuthFetch('/api/whatsapp/auto-replies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...autoReplyForm,
          id: editingAutoReplyId || autoReplyForm.id,
          title,
          response,
          keywords,
          priority: Number(autoReplyForm.priority || 100),
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر حفظ قاعدة الرد');
      await loadAutoReplyRules();
      setAutoReplyEditorOpen(false);
      resetAutoReplyForm();
      showNotice('success', 'تم حفظ قاعدة الرد التلقائي.');
    } catch (e: any) {
      const message = e?.message || 'تعذر حفظ قاعدة الرد';
      setAutoReplyFormError(message);
      showNotice('error', message);
    }
  };

  const toggleAutoReplyRule = async (rule: AutoReplyRule) => {
    try {
      const res = await waAuthFetch('/api/whatsapp/auto-replies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...rule, enabled: rule.enabled === false }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تحديث القاعدة');
      await loadAutoReplyRules();
      showNotice('success', rule.enabled === false ? 'تم تفعيل القاعدة.' : 'تم تعطيل القاعدة.');
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر تحديث القاعدة');
    }
  };

  const deleteAutoReplyRule = async (rule: AutoReplyRule) => {
    const confirmed = typeof window === 'undefined' ? true : window.confirm(`حذف قاعدة الرد: ${rule.title}؟`);
    if (!confirmed) return;
    try {
      const res = await waAuthFetch(`/api/whatsapp/auto-replies/${encodeURIComponent(rule.id)}`, { method: 'DELETE' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر حذف القاعدة');
      await loadAutoReplyRules();
      showNotice('success', 'تم حذف قاعدة الرد التلقائي.');
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر حذف القاعدة');
    }
  };

  const toggleSmartReply = (item: SmartReply) => {
    const same = activeSmartReplyId === item.id;
    setActiveSmartReplyId(same ? null : item.id);
    setActiveSmartReplySnapshot(same ? null : item);
  };

  const applyQuickReply = (text: string) => {
    setReplyText(text);
    showNotice('info', 'تم وضع الرد السريع في مربع الرد، راجعه ثم اضغط إرسال.');
  };

  const applySmartReply = (item: SmartReply) => {
    setReplyText(item.text);
    showNotice('info', 'تم اعتماد الرد الذكي في مربع الرد، راجعه ثم اضغط إرسال.');
  };

  const applyUrgentReply = (item: any) => {
    const phone = item?.conversation?.phone || item?.conversation?.id || '';
    if (phone) setSelectedPhone(phone);
    applyQuickReply(urgentReplyInfo[item.kind as UrgentReplyKind].reply);
  };

  const sendReply = async (text = replyText) => {
    const body = text.trim();
    if (!selectedPhone || !body || sending) return;
    setSending(true);
    showNotice('info', 'جارٍ إرسال الرد عبر واتساب...');
    try {
      const selectedIdentity = selectedPhone.startsWith('bsuid:') ? selectedPhone : cleanPhone(selectedPhone);
      if (selectedPhone.startsWith('bsuid:')) throw new Error('تم تسجيل المحادثة للإدارة؛ الرد بهوية BSUID غير مفعّل بعد. تواصل مع العميل عبر وسيلة موثقة.');
      const res = await waAuthFetch(`/api/whatsapp/conversations/${encodeURIComponent(selectedIdentity)}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: body, sentBy: 'admin' }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json?.result?.payload?.error?.message || json.error || 'فشل إرسال الرد');
      setReplyText('');
      await loadMessages(selectedPhone, true);
      await loadConversations(true);
      showNotice('success', 'تم إرسال الرد وفتح مسار واتساب بنجاح.');
    } catch (e: any) {
      const message = e?.message || 'فشل إرسال الرد';
      setError(message);
      showNotice('error', message);
    } finally {
      setSending(false);
    }
  };

  const setMode = async (mode: 'bot' | 'human') => {
    if (!selectedPhone) return;
    const selectedIdentity = selectedPhone.startsWith('bsuid:') ? selectedPhone : cleanPhone(selectedPhone);
    await waAuthFetch(`/api/whatsapp/conversations/${encodeURIComponent(selectedIdentity)}/mode`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode })
    }).catch(() => {});
    await loadMessages(selectedPhone, false);
    await loadConversations(true);
    showNotice('success', mode === 'human' ? 'تم تحويل المحادثة للدعم اليدوي.' : 'تم إرجاع المحادثة للبوت.');
  };

  const closeConversation = async () => {
    if (!selectedPhone) return;
    const selectedIdentity = selectedPhone.startsWith('bsuid:') ? selectedPhone : cleanPhone(selectedPhone);
    await waAuthFetch(`/api/whatsapp/conversations/${encodeURIComponent(selectedIdentity)}/close`, { method: 'POST' }).catch(() => {});
    await loadMessages(selectedPhone, false);
    await loadConversations(true);
    showNotice('success', 'تم إغلاق المحادثة.');
  };

  const [requestingRating, setRequestingRating] = useState(false);
  // Owner presses this once they know the order was delivered — the only honest trigger,
  // since there's no delivery-tracking signal. Sends the 1/2/3 rating question.
  const requestRating = async () => {
    if (!selectedPhone || requestingRating) return;
    if (selectedPhone.startsWith('bsuid:')) {
      showNotice('error', 'إرسال التقييم غير متاح لهذه الهوية دون رقم هاتف موثّق.');
      return;
    }
    setRequestingRating(true);
    try {
      const res = await waAuthFetch(`/api/whatsapp/conversations/${encodeURIComponent(cleanPhone(selectedPhone))}/request-rating`, { method: 'POST' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر إرسال طلب التقييم');
      await loadMessages(selectedPhone, true);
      showNotice('success', 'انرسل طلب التقييم للعميل');
    } catch (e: any) {
      showNotice('error', e?.message || 'تعذر إرسال طلب التقييم');
    } finally {
      setRequestingRating(false);
    }
  };

  return (
    <div dir="rtl" className="min-h-[calc(100vh-120px)] text-slate-900">
      {notice && <div className={cn('mb-4 rounded-2xl border px-4 py-3 text-sm font-black flex items-center gap-2', notice.type === 'success' ? 'border-emerald-100 bg-emerald-50 text-emerald-700' : notice.type === 'error' ? 'border-rose-100 bg-rose-50 text-rose-700' : 'border-sky-100 bg-sky-50 text-sky-700')}><AlertCircle size={16} /> {notice.text}</div>}
      {error && <div className="mb-4 rounded-2xl border border-rose-100 bg-rose-50 text-rose-700 px-4 py-3 text-sm font-bold">{error}</div>}
      <div className="dna wa-command-deck" style={{ display: 'grid', gap: 16, marginBottom: 16 }}>
        <div className="wa-hub-wrap">
          <DnaHubMap
            minHeight={240}
            ariaLabel="غرفة عمليات واتساب — مراقبة حية حسب الغضب والدفع والتوصيل والانتظار"
            animate={false}
            pulse={urgentRose}
            center={{ icon: <Headphones />, label: whatsappCommandPulse.health, ariaLabel: `${whatsappCommandPulse.health} · عاجل ${whatsappCommandPulse.urgentTotal} · أعلى انتظار ${humanMinutes(whatsappCommandPulse.maxWait)} · المسار الساخن ${whatsappCommandPulse.laneLabel}` }}
            live={{ on: counts.support > 0, label: `تحتاج دعم ${counts.support}` }}
            count={{ value: counts.unread, icon: <MessageCircle />, label: 'غير مقروء' }}
            overline={`غرفة عمليات واتساب · ${counts.all} محادثة`}
            title={whatsappCommandPulse.move}
            nodes={(['anger', 'payment', 'delivery', 'waiting'] as UrgentReplyKind[]).map((kind) => {
              const info = urgentReplyInfo[kind];
              const stat = operationLane[kind];
              const meta = stat.maxWait > 0 ? `ينتظر ${humanMinutes(stat.maxWait)}` : 'هادئ الآن';
              return {
                key: kind,
                icon: ({ anger: <Flame />, payment: <CreditCard />, delivery: <Truck />, waiting: <Clock /> } as Record<UrgentReplyKind, React.ReactNode>)[kind],
                tone: ({ anger: 'coral', payment: 'mint', delivery: 'sky', waiting: 'amber' } as const)[kind],
                label: stat.maxWait > 0 ? `${info.label} · ${humanMinutes(stat.maxWait)}` : info.label,
                value: stat.count,
                state: stat.count > 0 ? (kind === 'anger' ? 'attention' : 'ok') : 'off',
                onClick: () => setFilter(kind === 'waiting' ? 'unread' : 'all'),
                ariaLabel: `${info.label}: ${stat.count} · ${meta}`,
                title: meta,
              };
            })}
          />
        </div>
        {topSmartDecision && (
          <DnaStatusHeader
            icon={<Zap />}
            tone={whatsappCommandPulse.tone === 'danger' ? 'danger' : 'accent'}
            title={topSmartDecision.customer}
            subtitle={`قرار واتساب الآن · ${topSmartDecision.reason}`}
            divider="dashed"
            actions={<>
              <button type="button" onClick={() => { setSelectedPhone(topSmartDecision.item.conversation.phone); setFilter('needs_support'); }} className="dna-btn">
                <MessageCircle /> افتح المحادثة
              </button>
              <button type="button" onClick={() => applyUrgentReply(topSmartDecision.item)} className="dna-btnp">
                <Send /> جهّز الرد
              </button>
            </>}
          >
            <p className="wa-decision-reply">{topSmartDecision.reply}</p>
            {urgentReplies.length > 0 && (
              <div className="wa-urgent-list">
                <div className="wa-urgent-head" title={`${urgentReplies.length} حالة مرتبة حسب الانتظار والدفع والغضب والتوصيل`}>
                  <strong>الردود العاجلة</strong>
                  <span>{urgentReplies.length}</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                  {urgentReplies.map((item: any) => {
                    const c = item.conversation;
                    const info = urgentReplyInfo[item.kind as UrgentReplyKind];
                    return (
                      <button key={`${item.kind}-${c.phone || c.id}`} type="button" onClick={() => applyUrgentReply(item)} className="wa-urgent-item">
                        <span className="wa-urgent-top">
                          <span className="min-w-0">
                            <strong className="block truncate">{c.customerName || c.phone}</strong>
                            <small className="block truncate">{c.phone}</small>
                          </span>
                          <span className="wa-urgent-kind">{info.label}</span>
                        </span>
                        <span className="wa-urgent-text line-clamp-2">{c.lastInboundText || c.lastMessageText || 'محادثة تحتاج متابعة'}</span>
                        <span className="wa-urgent-foot">
                          <small>{item.waitingMinutes > 0 ? `ينتظر ${humanMinutes(item.waitingMinutes)}` : 'الآن'}</small>
                          <span>رد جاهز</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </DnaStatusHeader>
        )}
      </div>
      {/* Only after the fault has held for two consecutive checks. A single bad reading —
          a heartbeat landing mid-write, one slow request — used to flash a full-width red
          alarm at a bridge that was replying normally, then vanish seconds later. */}
      {bridge && bridge.transport === 'web_bridge' && bridge.connected === false && bridgeFaultConfirmed && (
        <DnaStatusHeader
          as="section"
          className="mb-4 wa-bridge-alert"
          icon={<CircleAlert />}
          tone="danger"
          title={<span role="alert">{bridge.reason === 'needs_auth'
                  ? 'واتساب يطلب إعادة ربط الجهاز — امسح رمز QR'
                  : bridge.reason === 'queue_stuck'
                    ? 'الردود تتجهّز ولا تُرسل — الاتصال بالسيرفر متعثّر'
                    : bridge.reason === 'starting'
                      ? 'الجهاز يشتغل ولم يكتمل بعد'
                      : 'جهاز الواتساب مفصول — البوت لا يرسل شيئًا الآن'}</span>}
          subtitle={<>{bridge.reason === 'never_seen'
                  ? 'ما وصلت أي نبضة من الجهاز إطلاقًا.'
                  : bridge.reason === 'queue_stuck'
                    ? `فشل قراءة الطابور ${bridge.pollFailures} مرات متتالية.`
                    : bridge.reason === 'starting'
                      ? 'وصلت نبضة، لكن الجهاز لم يبلّغ بأنه جاهز للرد.'
                      : `آخر نبضة قبل ${humanMinutes(bridge.minutesSinceSeen)}.`}
                {' '}الردود تتجمّع في الطابور ولا تصل الزبائن.</>}
          divider="dashed"
          actions={<>
            <DnaLive on={false} label="متوقف" />
            <button
              type="button"
              onClick={restartBridge}
              disabled={restartingBridge || bridge.restartCanFix === false}
              className="dna-btnp"
            >
              {restartingBridge ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw />} إعادة تشغيل الجهاز
            </button>
          </>}
        >
          <DnaStepper size="md" ariaLabel="صحة الجسر" steps={bridgeHealthSteps} reveal playKey={`${bridgePlayKey}:a`} />
          <p className="wa-bridge-hint">
            {/* A restart cannot re-link WhatsApp; saying so beats a button that
                looks like it should work and does not. */}
            {bridge.restartCanFix === false
              ? 'إعادة التشغيل ما تكفي هنا — لازم مسح رمز QR من واتساب الجوال.'
              : 'اضغط «إعادة تشغيل الجهاز» — يرجع خلال دقيقة تقريبًا.'}
          </p>
        </DnaStatusHeader>
      )}

      {/* Five tabs no longer fit a phone. w-fit let the bar grow past the viewport with
          no way to reach the last ones, so "نصوص البوت" and "جهاز الواتساب" were simply
          unreachable on mobile. Scroll horizontally instead, and keep each tab whole. */}
      <div className="mb-4 flex items-center gap-1.5 rounded-[1.5rem] border border-slate-100 bg-white p-1.5 shadow-sm w-full lg:w-fit overflow-x-auto whatsapp-tabs-scroll">
        {([
          { id: 'chats', label: 'المحادثات', icon: <MessageCircle size={16} />, badge: tabCounts.needs_support || 0, tone: 'rose' },
          { id: 'rules', label: 'قواعد الرد', icon: <Bot size={16} />, badge: autoReplyRules.length, tone: 'slate' },
          { id: 'texts', label: 'نصوص البوت', icon: <FileText size={16} />, badge: botTexts.filter((t) => (botTextEdits[t.key] ?? t.value).trim()).length, tone: 'slate' },
          { id: 'ratings', label: 'التقييمات', icon: <Star size={16} />, badge: Number(ratings?.count || 0), tone: 'slate' },
          // Everything about the bridge's health lives here, so a stuck bot is fixed
          // from one place instead of hunting across the console.
          { id: 'device', label: 'إنقاذ الواتساب', icon: bridge?.connected === false ? <CircleAlert size={16} className="text-rose-600" /> : <LifeBuoy size={16} />, badge: 0, tone: 'rose' },
        ] as const).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setCenterTab(t.id)}
            aria-pressed={centerTab === t.id}
            className={cn(
              // shrink-0 + nowrap: without them flex squeezes the tabs instead of
              // letting the row scroll, and Arabic labels break mid-word.
              'shrink-0 whitespace-nowrap rounded-2xl px-4 sm:px-5 py-2.5 text-xs font-black transition flex items-center gap-2',
              centerTab === t.id ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-50',
            )}
          >
            <span className="inline-flex" aria-hidden="true">{t.icon}</span>
            <span>{t.label}</span>
            {t.badge > 0 && (
              <span className={cn(
                'rounded-full px-2 py-0.5 text-[11px] tabular-nums',
                centerTab === t.id ? 'bg-white/20 text-white'
                  : t.tone === 'rose' ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-500',
              )}>{t.badge}</span>
            )}
          </button>
        ))}
      </div>

      {centerTab === 'rules' && (
      <section className="mb-4 rounded-[1.5rem] border border-slate-100 bg-white p-4 shadow-sm">
        <div className="mb-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <div className="font-black text-slate-900 flex items-center gap-2"><Bot size={18} className="text-emerald-600" /> قواعد الرد التلقائي</div>
            <div className="mt-1 text-[11px] font-bold text-slate-400">تشتغل قبل الردود الافتراضية، ويمكن تعطيلها أو حذفها بأي وقت</div>
            {dataCheck.result && (
              <div className="mt-3 rounded-2xl border border-sky-100 bg-sky-50/60 p-3">
                <div className="text-[11px] font-black text-sky-900 mb-2"><Search size={14} className="inline-block align-[-2px]" aria-hidden="true" /> ما يراه البوت من بياناتك</div>
                <div className="flex flex-wrap gap-2 text-[11px] font-bold">
                  {[
                    { label: 'أصناف تظهر بالمنيو', value: dataCheck.result?.visibleToBot?.productsShownInMenu, critical: true },
                    { label: 'منتجات', value: dataCheck.result?.visibleToBot?.products },
                    { label: 'عملاء', value: dataCheck.result?.visibleToBot?.customers },
                    { label: 'طلبات', value: dataCheck.result?.visibleToBot?.orders },
                    { label: 'فواتير', value: dataCheck.result?.visibleToBot?.invoices },
                  ].map((row) => {
                    const n = Number(row.value || 0);
                    const bad = row.critical && n === 0;
                    return (
                      <span key={row.label} className={cn('rounded-xl px-2.5 py-1.5 border', bad ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-white border-slate-200 text-slate-600')}>
                        {row.label}: <b className="tabular-nums">{n}</b>{bad ? <> <CircleAlert size={14} className="inline-block align-[-2px] text-rose-600" aria-hidden="true" /></> : ''}
                      </span>
                    );
                  })}
                  <span className={cn('rounded-xl px-2.5 py-1.5 border', dataCheck.result?.transportConfigReady ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-amber-50 border-amber-200 text-amber-700')}>
                    إعداد القناة ({dataCheck.result?.transport || 'غير معروف'}): <b>{dataCheck.result?.transportConfigReady ? <>جاهز <CheckCircle2 size={14} className="inline-block align-[-2px] text-emerald-600" aria-hidden="true" /></> : 'ناقص — لن تُعالج Webhooks بأمان'}</b>
                  </span>
                </div>
                {Number(dataCheck.result?.visibleToBot?.productsShownInMenu || 0) === 0 && (
                  <div className="mt-2 text-[11px] font-bold text-rose-700">
                    البوت لا يرى أي منتج، فـ«اكتب منيو» يرد برابط الموقع فقط والبحث برقم الهاتف لا يجد شيئًا. هذا سبب العطل.
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={seedDefaultAutoReplyRules}
              title="يركّب باقة قواعد جاهزة. أي قاعدة عندك ما تتغيّر."
              className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-black text-emerald-700 hover:bg-emerald-100 flex items-center justify-center gap-2"
            >
              <Sparkles size={14} className="inline-block align-[-2px]" aria-hidden="true" /> القواعد الجاهزة
            </button>
            <button
              type="button"
              onClick={runDataCheck}
              disabled={dataCheck.loading}
              title="يسأل البوت: كم منتج وعميل وطلب تشوف فعلاً؟"
              className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-black text-sky-700 hover:bg-sky-100 disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {dataCheck.loading ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} className="inline-block align-[-2px]" aria-hidden="true" />} فحص البيانات
            </button>
            {/* The restart button lived here and in the جهاز الواتساب tab — one place is
                enough, and that tab is where device controls belong. Removed the copy. */}
            <button type="button" onClick={startNewAutoReply} className="rounded-2xl bg-slate-900 px-4 py-2.5 text-xs font-black text-white hover:bg-slate-800 flex items-center justify-center gap-2">
              <Plus size={14} /> إضافة قاعدة
            </button>
          </div>
        </div>

        {autoReplyEditorOpen && (
          <div ref={autoReplyEditorRef} className="mb-3 rounded-3xl border border-emerald-100 bg-emerald-50/40 p-3 space-y-3">
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_180px_150px_150px] gap-2">
              <input
                value={autoReplyForm.title}
                onChange={(e) => { setAutoReplyForm((prev) => ({ ...prev, title: e.target.value })); setAutoReplyFormError(''); }}
                placeholder="اسم القاعدة: أسعار المجبوس"
                className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
              <input
                type="number"
                value={autoReplyForm.priority || 100}
                onChange={(e) => setAutoReplyForm((prev) => ({ ...prev, priority: Number(e.target.value || 100) }))}
                placeholder="الأولوية"
                className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
              <select
                value={autoReplyForm.matchMode}
                onChange={(e) => setAutoReplyForm((prev) => ({ ...prev, matchMode: e.target.value as AutoReplyRule['matchMode'] }))}
                className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold outline-none focus:ring-2 focus:ring-emerald-500/20"
              >
                <option value="any">أي كلمة</option>
                <option value="all">كل الكلمات</option>
                <option value="exact">تطابق كامل</option>
              </select>
              <select
                value={autoReplyForm.action}
                onChange={(e) => setAutoReplyForm((prev) => ({ ...prev, action: e.target.value as AutoReplyRule['action'] }))}
                className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold outline-none focus:ring-2 focus:ring-emerald-500/20"
              >
                <option value="reply">يرد تلقائي</option>
                <option value="products">يرد من المنتجات</option>
                <option value="human">يحوّل للموظف</option>
              </select>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-2">
              <textarea
                value={autoReplyKeywordsText}
                onChange={(e) => { setAutoReplyKeywordsText(e.target.value); setAutoReplyFormError(''); }}
                placeholder={'كلمات مفتاحية، كل كلمة بسطر\nمجبوس\nللمجبوس\nاسعار المجبوس'}
                className="min-h-[120px] rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm leading-6 outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
              <textarea
                value={autoReplyForm.response}
                onChange={(e) => { setAutoReplyForm((prev) => ({ ...prev, response: e.target.value })); setAutoReplyFormError(''); }}
                placeholder={autoReplyForm.action === 'products'
                  ? 'اختياري: نص احتياطي إذا ما لقى صنف مطابق. الرد الأساسي سيطلع من قائمة المنتجات الحالية.'
                  : 'نص الرد. تقدر تستخدم: {menu_link} أو {track_link}\nمثال: حياك الله، أسعار المجبوس حسب المنيو الحالي هنا:\n{menu_link}'}
                className="min-h-[120px] rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm leading-6 outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
            {autoReplyFormError && <div className="rounded-2xl border border-rose-100 bg-rose-50 px-3 py-2 text-xs font-black text-rose-700">{autoReplyFormError}</div>}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-black text-slate-600">
                <input type="checkbox" checked={autoReplyForm.enabled !== false} onChange={(e) => setAutoReplyForm((prev) => ({ ...prev, enabled: e.target.checked }))} />
                مفعّلة
              </label>
              <div className="flex gap-2">
                <button type="button" onClick={() => { setAutoReplyEditorOpen(false); resetAutoReplyForm(); }} className="rounded-2xl bg-white border border-slate-200 px-3 py-2 text-xs font-black text-slate-600 hover:bg-slate-50">إلغاء</button>
                <button type="button" onClick={saveAutoReplyRule} className="rounded-2xl bg-emerald-600 px-3 py-2 text-xs font-black text-white hover:bg-emerald-700 flex items-center gap-1"><Save size={14} /> حفظ القاعدة</button>
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-2">
          {autoReplyRules.length ? autoReplyRules.map((rule) => (
            <div key={rule.id} className={cn('rounded-2xl border p-3', rule.enabled === false ? 'border-slate-100 bg-slate-50 opacity-70' : 'border-emerald-100 bg-white')}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-black text-slate-900 truncate">{rule.title}</div>
                  <div className="mt-1 text-[11px] font-bold text-slate-400">{rule.action === 'human' ? 'تحويل للموظف' : rule.action === 'products' ? 'من قائمة المنتجات' : 'رد تلقائي'} · أولوية {rule.priority || 100}</div>
                </div>
                <span className={cn('rounded-full px-2 py-1 text-[11px] font-black', rule.enabled === false ? 'bg-slate-200 text-slate-500' : 'bg-emerald-50 text-emerald-700')}>{rule.enabled === false ? 'متوقفة' : 'مفعلة'}</span>
              </div>
              <div className="mt-2 line-clamp-2 text-xs font-bold leading-5 text-slate-500">{(rule.keywords || []).join('، ')}</div>
              <div className="mt-2 line-clamp-2 text-xs leading-5 text-slate-600">{rule.action === 'products' && !rule.response ? 'يقرأ الرد مباشرة من قائمة المنتجات الحالية.' : rule.response}</div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <button type="button" onClick={() => toggleAutoReplyRule(rule)} className="rounded-xl bg-slate-100 px-2.5 py-1.5 text-[11px] font-black text-slate-700 hover:bg-slate-200">{rule.enabled === false ? 'تفعيل' : 'تعطيل'}</button>
                <button type="button" onClick={() => startEditAutoReply(rule)} className="rounded-xl bg-white border border-slate-200 px-2.5 py-1.5 text-[11px] font-black text-slate-700 hover:bg-slate-50">تعديل</button>
                <button type="button" onClick={() => deleteAutoReplyRule(rule)} className="rounded-xl bg-rose-50 px-2.5 py-1.5 text-[11px] font-black text-rose-700 hover:bg-rose-100">حذف</button>
              </div>
            </div>
          )) : (
            <div className="rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/40 p-5 text-center lg:col-span-2 2xl:col-span-3">
              <div className="text-sm font-black text-slate-800">ما عندك أي قاعدة رد تلقائي بعد</div>
              <div className="mx-auto mt-1.5 max-w-md text-xs font-bold leading-5 text-slate-500">
                ركّب الباقة الجاهزة بضغطة: ترحيب، منيو، تتبع الطلب، التوصيل، الأسعار، أوقات الدوام، الدفع، العروض، الولائم، والشكاوى — وكلها تتعدّل وتتحذف براحتك بعدها.
              </div>
              <button
                type="button"
                onClick={seedDefaultAutoReplyRules}
                className="mt-3 rounded-2xl bg-emerald-600 px-5 py-2.5 text-xs font-black text-white shadow-lg shadow-emerald-200 transition-all hover:-translate-y-0.5 hover:bg-emerald-700"
              >
                <Sparkles size={14} className="inline-block align-[-2px]" aria-hidden="true" /> ركّب القواعد الجاهزة
              </button>
            </div>
          )}
        </div>
      </section>
      )}

      {centerTab === 'texts' && (
      <section className="mb-4 rounded-[1.5rem] border border-slate-100 bg-white p-4 shadow-sm">
        <div className="mb-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <div className="font-black text-slate-900 flex items-center gap-2"><FileText size={14} className="inline-block align-[-2px]" aria-hidden="true" /> نصوص البوت</div>
            <div className="mt-1 text-[11px] font-bold text-slate-400">
              عدّل صياغة أي رسالة يرسلها البوت. اترك الخانة فاضية ليرجع للنص الافتراضي — البوت ما يسكت أبدًا.
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadBotTexts}
              disabled={botTextsBusy}
              className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-black text-slate-600 hover:bg-slate-100 disabled:opacity-60"
            >
              تحديث
            </button>
            <button
              type="button"
              onClick={saveBotTexts}
              disabled={botTextsBusy || !botTexts.length}
              className="rounded-2xl bg-emerald-600 px-5 py-2.5 text-xs font-black text-white hover:bg-emerald-700 disabled:opacity-60 flex items-center gap-2"
            >
              {botTextsBusy ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} className="inline-block align-[-2px]" aria-hidden="true" />} حفظ الكل
            </button>
          </div>
        </div>
        {botTextsBusy && !botTexts.length ? (
          <div className="p-10 flex items-center justify-center"><AdminMicroLoader size={32} label="جاري التحميل" /></div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {botTexts.map((t) => {
              // Pre-fill the box with real, editable text — the saved override if there is
              // one, otherwise the default. Showing the default only as a placeholder made
              // it look present but un-selectable ("ما أقدر أحدد ولا شي"). "معدّل" still means
              // the text differs from the default; saving default-equal text stores nothing.
              const current = botTextEdits[t.key] ?? (t.value || t.defaultText);
              const overridden = current.trim() !== t.defaultText.trim();
              return (
                <div key={t.key} className={cn('rounded-2xl border p-3', overridden ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-100 bg-slate-50/40')}>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="text-[12px] font-black text-slate-700">{t.label}</div>
                    <div className="flex items-center gap-2">
                      <span className={cn('text-[11px] font-black rounded-lg px-2 py-0.5', overridden ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-400')}>
                        {overridden ? 'معدّل' : 'افتراضي'}
                      </span>
                      {overridden && (
                        <button
                          type="button"
                          onClick={() => setBotTextEdits((prev) => ({ ...prev, [t.key]: t.defaultText }))}
                          className="text-[11px] font-black text-rose-500 hover:text-rose-700"
                          title="الرجوع للنص الافتراضي"
                        >
                          استرجاع
                        </button>
                      )}
                    </div>
                  </div>
                  {t.hint && <div className="mb-2 text-[11px] font-bold text-sky-600">{t.hint}</div>}
                  <textarea
                    dir="rtl"
                    value={current}
                    placeholder={t.defaultText}
                    onChange={(e) => setBotTextEdits((prev) => ({ ...prev, [t.key]: e.target.value }))}
                    rows={5}
                    className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-[12px] font-bold leading-relaxed outline-none focus:border-emerald-400 resize-y"
                  />
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}

      {centerTab === 'device' && (
      <section className="mb-4 rounded-[1.5rem] border border-slate-100 bg-white p-4 shadow-sm">
        <div className="mb-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <div className="font-black text-slate-900 flex items-center gap-2"><LifeBuoy size={14} className="inline-block align-[-2px] text-rose-600" aria-hidden="true" /> مركز إنقاذ الواتساب</div>
            <div className="mt-1 text-[11px] font-bold text-slate-400">يعرف العطل بالضبط ويشغّل الإجراء الصحيح — بدون تعديل كود</div>
            {recovery?.checkedAt && (
              <div className="mt-1 text-[11px] font-bold text-slate-400">آخر تشخيص: {formatTime(recovery.checkedAt)}</div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadRecoveryCenter(true)}
              disabled={recoveryBusy}
              className="dna-btn"
            >
              {recoveryBusy ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} className="inline-block align-[-2px]" aria-hidden="true" />} تشخيص الآن
            </button>
            <span className={cn(
              'rounded-2xl px-4 py-2 text-xs font-black border',
              bridge?.connected ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : bridge?.reason === 'needs_auth' ? 'bg-amber-50 border-amber-200 text-amber-700'
                : 'bg-rose-50 border-rose-200 text-rose-700',
            )}>
              {bridge?.connected ? <><CircleDot size={14} className="inline-block align-[-2px] text-emerald-600" aria-hidden="true" /> يعمل</>
                : bridge?.reason === 'needs_auth' ? <><KeyRound size={14} className="inline-block align-[-2px] text-amber-600" aria-hidden="true" /> يحتاج ربط</>
                : bridge?.reason === 'starting' ? <><CircleDot size={14} className="inline-block align-[-2px] text-amber-500" aria-hidden="true" /> يشتغل</>
                : bridge?.reason === 'queue_stuck' ? <><CircleAlert size={14} className="inline-block align-[-2px] text-rose-600" aria-hidden="true" /> الطابور متعثّر</>
                : bridge ? <><CircleAlert size={14} className="inline-block align-[-2px] text-rose-600" aria-hidden="true" /> مفصول</> : '…'}
            </span>
          </div>
        </div>

        {recovery?.diagnosis && (
          <div className={cn(
            'mb-4 rounded-2xl border-2 p-4',
            recovery.diagnosis.severity === 'ok'
              ? 'border-emerald-200 bg-emerald-50/70'
              : recovery.diagnosis.severity === 'critical'
                ? 'border-rose-300 bg-rose-50/80'
                : 'border-amber-300 bg-amber-50/80',
          )}>
            <div className={cn(
              'text-sm font-black',
              recovery.diagnosis.severity === 'ok' ? 'text-emerald-800'
                : recovery.diagnosis.severity === 'critical' ? 'text-rose-800' : 'text-amber-900',
            )}>
              {recovery.diagnosis.severity === 'ok' ? <CheckCircle2 size={14} className="inline-block align-[-2px] text-emerald-600" aria-hidden="true" /> : recovery.diagnosis.severity === 'critical' ? <CircleAlert size={14} className="inline-block align-[-2px] text-rose-600" aria-hidden="true" /> : <CircleDot size={14} className="inline-block align-[-2px] text-amber-500" aria-hidden="true" />}
              {' '}{recovery.diagnosis.title}
            </div>
            <div className="mt-1.5 text-[12px] font-bold leading-6 text-slate-600">{recovery.diagnosis.explanation}</div>
            {Array.isArray(recovery.diagnosis.steps) && recovery.diagnosis.steps.length > 0 && (
              <ol className="mt-2 space-y-1 text-[11px] font-bold text-slate-600">
                {recovery.diagnosis.steps.map((step: string, index: number) => (
                  <li key={`${index}-${step}`} className="flex items-start gap-2">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-black text-slate-700">{index + 1}</span>
                    <span className="leading-5">{step}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}

        {recovery?.control?.restartPending && (
          <div className="mb-4 rounded-2xl border border-sky-200 bg-sky-50 p-3 text-[11px] font-black text-sky-800">
            <Hourglass size={14} className="inline-block align-[-2px]" aria-hidden="true" /> طلب الإصلاح محفوظ وينتظر الجهاز
            {recovery.control.restartRequestedMinutesAgo !== null
              ? ` منذ ${humanMinutes(recovery.control.restartRequestedMinutesAgo)}`
              : ''}.
            {' '}عند أول نبضة يستلمه الجهاز ويعيد تشغيل نفسه.
          </div>
        )}

        {/* The pairing code, drawn from block characters the bridge sent. It never
            passes through an external QR service — a WhatsApp session key stays ours. */}
        {bridge?.qrArt ? (
          <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/60 p-4 mb-4">
            <div className="text-[12px] font-black text-amber-800 mb-3">
              <KeyRound size={14} className="inline-block align-[-2px]" aria-hidden="true" /> امسح الرمز من واتساب المطعم: الإعدادات ← الأجهزة المرتبطة ← ربط جهاز
            </div>
            <div className="flex justify-center">
              <pre
                dir="ltr"
                className="inline-block bg-white text-black p-4 rounded-xl border border-slate-200 select-all"
                style={{ fontFamily: 'Menlo, Monaco, monospace', fontSize: '9px', lineHeight: '0.9', letterSpacing: 0 }}
              >{bridge.qrArt}</pre>
            </div>
            <div className="mt-3 text-[11px] font-bold text-amber-700 text-center">
              الرمز يتجدد تلقائيًا كل ~20 ثانية · اضغط تحديث لو ما نجح المسح
            </div>
          </div>
        ) : bridge?.reason === 'needs_auth' ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-6 text-center mb-4">
            <div className="text-[12px] font-black text-amber-800"><KeyRound size={14} className="inline-block align-[-2px]" aria-hidden="true" /> الجهاز يحتاج ربط — جاري إحضار الرمز…</div>
            <div className="mt-1 text-[11px] font-bold text-amber-600">يظهر خلال نصف دقيقة تقريبًا ما دامت هذه الصفحة مفتوحة.</div>
          </div>
        ) : null}

        {(bridge?.needsAuthScan || bridge?.reason === 'needs_auth') && (
          <div className="rounded-2xl border border-amber-200 bg-white/80 p-4 mb-4">
            {bridge?.pairingCode ? (
              <>
                <div className="text-[12px] font-black text-amber-800 mb-2">
                  <Smartphone size={14} className="inline-block align-[-2px]" aria-hidden="true" /> رمز الربط برقم الهاتف
                </div>
                <div dir="ltr" className="text-center text-2xl font-black tracking-[0.25em] text-slate-900 select-all">
                  {String(bridge.pairingCode).length === 8 ? `${String(bridge.pairingCode).slice(0, 4)}-${String(bridge.pairingCode).slice(4)}` : bridge.pairingCode}
                </div>
                <div className="mt-2 text-[11px] font-bold leading-5 text-amber-700 text-center">
                  في جوال المطعم: واتساب ← الإعدادات ← الأجهزة المرتبطة ← ربط جهاز ← «الربط برقم الهاتف بدلًا من ذلك»، ثم اكتب الرمز. صالح لدقائق قليلة.
                </div>
              </>
            ) : (
              <div className="text-[11px] font-bold leading-5 text-slate-600 text-center">
                لوحة التحكم مفتوحة على جوال المطعم نفسه؟ اطلب رمزًا من 8 خانات واكتبه في واتساب بدل مسح الرمز.
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {!bridge?.pairingPhoneKnown && (
                <input
                  type="tel"
                  inputMode="tel"
                  dir="ltr"
                  autoComplete="off"
                  placeholder="965XXXXXXXX"
                  aria-label="رقم واتساب المطعم"
                  value={pairingPhoneInput}
                  onChange={(event) => setPairingPhoneInput(event.target.value)}
                  className="w-40 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-[13px] font-bold text-slate-800"
                />
              )}
              <button
                type="button"
                onClick={requestPairingCode}
                disabled={pairingBusy || (!bridge?.pairingPhoneKnown && pairingPhoneInput.replace(/\D/g, '').length < 8)}
                className="dna-btn"
              >
                {pairingBusy ? <Loader2 size={14} className="animate-spin" /> : <Smartphone size={14} className="inline-block align-[-2px]" aria-hidden="true" />} {bridge?.pairingCode ? 'رمز جديد' : 'ربط برقم الهاتف بدل QR'}
              </button>
            </div>
          </div>
        )}

        {Array.isArray(recovery?.checks) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2 mb-4">
            {recovery.checks.map((check: any) => (
              <div key={check.id} className={cn(
                'rounded-2xl border p-3',
                check.status === 'ok' ? 'border-emerald-100 bg-emerald-50/60'
                  : check.status === 'critical' ? 'border-rose-200 bg-rose-50/60'
                  : check.status === 'action' ? 'border-amber-200 bg-amber-50/70'
                  : 'border-slate-200 bg-slate-50/70',
              )}>
                <div className={cn(
                  'text-[11px] font-black',
                  check.status === 'ok' ? 'text-emerald-800'
                    : check.status === 'critical' ? 'text-rose-800'
                    : check.status === 'action' ? 'text-amber-800' : 'text-slate-700',
                )}>
                  {check.status === 'ok' ? <CheckCircle2 size={14} className="inline-block align-[-2px] text-emerald-600" aria-hidden="true" /> : check.status === 'critical' ? <CircleAlert size={14} className="inline-block align-[-2px] text-rose-600" aria-hidden="true" /> : check.status === 'action' ? <KeyRound size={14} className="inline-block align-[-2px] text-amber-600" aria-hidden="true" /> : <CircleDot size={14} className="inline-block align-[-2px] text-amber-500" aria-hidden="true" />}
                  {' '}{check.label}
                </div>
                <div className="mt-1 text-[11px] font-bold leading-5 text-slate-500">{check.detail}</div>
              </div>
            ))}
          </div>
        )}

        <div className="dna wa-bridge-path mb-4">
          <DnaStepper size="md" ariaLabel="صحة الجسر: الجهاز ثم الجسر ثم الطابور ثم البوت" steps={bridgeHealthSteps} reveal playKey={`${bridgePlayKey}:b`} />
          <p className="wa-bridge-meta">
            {[
              { label: 'آخر نبضة', value: bridge ? humanMinutes(bridge.minutesSinceSeen) : '—' },
              { label: 'آخر سحب ناجح', value: bridge?.lastPollOkAt ? formatTime(bridge.lastPollOkAt) : '—' },
              { label: 'الرقم', value: bridge?.account || '—' },
              { label: 'فشل الطابور', value: String(bridge?.pollFailures ?? 0) },
              { label: 'بانتظار الإرسال', value: String(recovery?.queue?.pending ?? '—') },
              { label: 'عالق بالإرسال', value: String(recovery?.queue?.stuckProcessing ?? '—') },
              { label: 'اختبار المخ', value: recovery?.bot ? `${recovery.bot.testsPassed}/${recovery.bot.testsTotal}` : '—' },
              { label: 'الإصلاح الذاتي', value: 'مفعّل' },
            ].map((k) => (
              <span key={k.label}>{k.label} <b className="tabular-nums">{k.value}</b></span>
            ))}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={autoRepairBridge}
            disabled={repairingBridge}
            title="يشخّص ثم يطلب إعادة تشغيل آمنة فقط إذا كان العطل يحتاجها"
            className="dna-btnp"
          >
            {repairingBridge ? <Loader2 size={14} className="animate-spin" /> : <LifeBuoy size={14} className="inline-block align-[-2px]" aria-hidden="true" />} إصلاح تلقائي
          </button>
          <button
            type="button"
            onClick={restartBridge}
            disabled={restartingBridge}
            title="لو البوت واقف أو ما يرد"
            className="dna-btn"
          >
            {restartingBridge ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} className="inline-block align-[-2px]" aria-hidden="true" />} إعادة تشغيل الجهاز
          </button>
          <button
            type="button"
            onClick={relinkBridge}
            disabled={relinkingBridge}
            title="يفصل الجلسة ويطلب رمز QR جديد"
            className="dna-btn"
          >
            {relinkingBridge ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} className="inline-block align-[-2px]" aria-hidden="true" />} إعادة ربط (QR جديد)
          </button>
          <button
            type="button"
            onClick={runBotBrainSelfTest}
            disabled={brainTestBusy}
            title="يشغّل المنيو والترحيب والمساعدة داخليًا، من دون مراسلة أي زبون"
            className="dna-btn"
          >
            {brainTestBusy ? <Loader2 size={14} className="animate-spin" /> : <Brain size={14} className="inline-block align-[-2px]" aria-hidden="true" />} اختبار مخ البوت
          </button>
        </div>

        {brainTest && Array.isArray(brainTest.checks) && (
          <div className="mt-4 rounded-2xl border border-violet-100 bg-violet-50/40 p-3">
            <div className="text-[11px] font-black text-violet-900">
              <Brain size={14} className="inline-block align-[-2px]" aria-hidden="true" /> نتيجة مخ البوت: {brainTest.ok ? `سليم — ${brainTest.passed}/${brainTest.total}` : `يحتاج انتباه — ${brainTest.passed}/${brainTest.total}`}
            </div>
            <div className="mt-2 grid grid-cols-1 md:grid-cols-3 gap-2">
              {brainTest.checks.map((check: any) => (
                <div key={check.id} className="rounded-xl border border-white bg-white/80 p-2.5">
                  <div className={cn('text-[11px] font-black', check.ok ? 'text-emerald-700' : 'text-rose-700')}>
                    {check.ok ? <CheckCircle2 size={14} className="inline-block align-[-2px] text-emerald-600" aria-hidden="true" /> : <CircleAlert size={14} className="inline-block align-[-2px] text-rose-600" aria-hidden="true" />} {check.label}
                  </div>
                  <div className="mt-1 text-[11px] font-bold leading-5 text-slate-500">
                    {check.ok ? check.preview : check.error || 'لم ينتج ردًا'}
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-2 text-[11px] font-bold text-violet-600">اختبار داخلي فقط — لم تُرسل أي رسالة ولم تتغير أي محادثة.</div>
          </div>
        )}

        {recovery?.queue?.latestFailure?.label && (
          <div className="mt-4 rounded-2xl border border-amber-100 bg-amber-50/50 p-3 text-[11px] font-bold leading-6 text-amber-800">
            آخر سبب فشل محفوظ: <span className="font-black">{recovery.queue.latestFailure.label}</span>
            {recovery.queue.latestFailure.detail ? <span className="block text-[11px] text-amber-700">{recovery.queue.latestFailure.detail}</span> : null}
          </div>
        )}

        <div className="mt-4 rounded-2xl border border-slate-100 bg-slate-50/40 p-3 text-[11px] font-bold text-slate-500 leading-6">
          الخدمة تصلّح نفسها تلقائيًا إذا تعلّقت، و«إصلاح تلقائي» يطلب إعادة تشغيل آمنة من هنا.
          إذا كان الماك مطفأ أو بلا إنترنت فلا توجد لوحة ويب تستطيع تشغيل جهاز مطفأ؛ بمجرد تشغيله وعودة الإنترنت تبدأ الخدمة تلقائيًا.
          لا تستخدم «QR جديد» إلا عندما يقول التشخيص إن الجلسة تحتاج ربطًا.
        </div>
      </section>
      )}

      {centerTab === 'ratings' && (
      <section className="mb-4 rounded-[1.5rem] border border-slate-100 bg-white p-4 shadow-sm">
        <div className="mb-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <div className="font-black text-slate-900 flex items-center gap-2"><Star size={14} className="inline-block align-[-2px] text-amber-500" aria-hidden="true" /> تقييمات العملاء</div>
            <div className="mt-1 text-[11px] font-bold text-slate-400">آخر 30 يوم — من ردود العملاء على طلب التقييم</div>
          </div>
          <button type="button" onClick={loadRatings} disabled={ratingsBusy} className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-black text-slate-600 hover:bg-slate-100 disabled:opacity-60">
            {ratingsBusy ? <Loader2 size={14} className="inline animate-spin" /> : '↻'} تحديث
          </button>
        </div>

        {ratingsBusy && !ratings ? (
          <div className="p-10 flex items-center justify-center"><AdminMicroLoader size={32} label="جاري التحميل" /></div>
        ) : !ratings || ratings.count === 0 ? (
          <div className="p-10 text-center text-slate-400 font-bold border border-dashed rounded-2xl">
            ما فيه تقييمات بعد. افتح محادثة واضغط «اطلب تقييم» بعد ما يوصل الطلب.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              {[
                { label: 'المتوسط', value: `${ratings.average} / 3`, cls: 'bg-amber-50 border-amber-200 text-amber-700' },
                { label: 'ممتاز', value: ratings.good, cls: 'bg-emerald-50 border-emerald-200 text-emerald-700' },
                { label: 'جيد', value: ratings.ok, cls: 'bg-sky-50 border-sky-200 text-sky-700' },
                { label: 'يحتاج تحسين', value: ratings.bad, cls: 'bg-rose-50 border-rose-200 text-rose-700' },
              ].map((k) => (
                <div key={k.label} className={cn('rounded-2xl border p-3 text-center', k.cls)}>
                  <div className="text-2xl font-black tabular-nums">{k.value}</div>
                  <div className="text-[11px] font-bold mt-1">{k.label}</div>
                </div>
              ))}
            </div>
            <div className="space-y-2 max-h-[52vh] overflow-y-auto pr-1">
              {ratings.recent.map((r: any, i: number) => (
                <div key={i} className={cn('flex items-center justify-between gap-3 rounded-2xl border p-3', r.score <= 1 ? 'border-rose-200 bg-rose-50/50' : 'border-slate-100 bg-slate-50/40')}>
                  <div className="min-w-0">
                    <div className="font-black text-slate-800 text-[13px] truncate">{r.name || 'عميل'}</div>
                    <div className="text-[11px] font-bold text-slate-400">{r.createdAt ? new Date(r.createdAt).toLocaleString('ar-KW-u-nu-latn', { dateStyle: 'short', timeStyle: 'short' }) : ''}</div>
                  </div>
                  <span className={cn('shrink-0 rounded-xl px-3 py-1.5 text-[11px] font-black border', r.score >= 3 ? 'bg-emerald-100 text-emerald-700 border-emerald-200' : r.score === 2 ? 'bg-sky-100 text-sky-700 border-sky-200' : 'bg-rose-100 text-rose-700 border-rose-200')}>
                    {r.score >= 3 ? <><Star size={14} className="inline-block align-[-2px]" aria-hidden="true" /> ممتاز</> : r.score === 2 ? <><ThumbsUp size={14} className="inline-block align-[-2px]" aria-hidden="true" /> جيد</> : <><CircleAlert size={14} className="inline-block align-[-2px]" aria-hidden="true" /> يحتاج تحسين</>}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
      )}

      <div className={cn(
        'grid grid-cols-1 xl:grid-cols-[360px_minmax(0,1fr)] gap-4 h-auto xl:h-[calc(100vh-146px)] min-h-0 xl:min-h-[820px] whatsapp-support-workspace',
        centerTab !== 'chats' && 'hidden',
      )}>
        <section className="rounded-[1.5rem] bg-white border border-slate-100 shadow-md overflow-hidden flex flex-col min-h-[320px] max-h-[440px] xl:min-h-[820px] xl:max-h-none">
          <div className="p-4 border-b border-slate-100 space-y-3">
            <div className="flex items-center gap-2 rounded-2xl bg-slate-50 border border-slate-100 px-3 py-2 max-md:py-0">
              <Search size={18} className="text-slate-400" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="بحث بالرقم أو الاسم أو آخر رسالة" className="bg-transparent outline-none flex-1 text-sm max-md:!min-h-[44px]" />
              <button onClick={() => loadConversations()} className="p-1.5 rounded-xl hover:bg-white text-slate-500 max-md:min-w-[44px] max-md:min-h-[44px] max-md:inline-flex max-md:items-center max-md:justify-center"><RefreshCw size={16} /></button>
            </div>
            <div className="grid grid-cols-5 gap-1 text-[11px] font-bold">
              {WA_INBOX_TABS.map((tab) => {
                const total = tabCounts[tab.id] ?? 0;
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setFilter(tab.id as any)}
                    title={tab.hint}
                    aria-pressed={active}
                    aria-label={`${tab.label}: ${total}`}
                    className={cn(
                      'rounded-xl px-2 py-1.5 transition flex flex-col items-center justify-center gap-0.5 leading-none',
                      active ? `${tab.activeClass} text-white shadow-sm` : 'bg-slate-50 text-slate-500 hover:bg-slate-100',
                    )}
                  >
                    <span>{tab.label}</span>
                    <span className={cn(
                      'text-[13px] tabular-nums font-extrabold',
                      active ? 'text-white' : total ? tab.countClass : 'text-slate-300',
                    )}>{total}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {loading ? <div className="h-full flex items-center justify-center"><AdminMicroLoader size={32} label="جاري تحميل المحادثات" /></div> : filtered.length ? filtered.map((c) => {
              const actionState = getConversationActionState(c);
              const temperature = getCustomerTemperature(c);
              const active = selectedPhone === (c.phone || c.id);
              const slaInfo = getConversationSlaInfo(c, slaNowMs);
              return (
              <button key={c.phone || c.id} onClick={() => setSelectedPhone(c.phone || c.id)} className={cn('w-full text-right rounded-2xl p-4 border transition group', selectedPhone === (c.phone || c.id) ? 'bg-slate-50 border border-slate-200 text-slate-900 text-white border-slate-900 shadow-md' : 'bg-white hover:bg-slate-50 border-slate-100')}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-black truncate flex items-center gap-2"><UserRound size={16} /> {c.customerName || c.phone}</div>
                    <div className={cn('text-xs mt-1 truncate', selectedPhone === (c.phone || c.id) ? 'text-white/60' : 'text-slate-400')}>{c.phone}</div>
                  </div>
                  {!!Number(c.unreadCount || 0) && <span className="bg-rose-500 text-white text-[11px] rounded-full min-w-6 h-6 flex items-center justify-center font-black">{c.unreadCount}</span>}
                </div>
                <div className={cn('text-sm mt-3 line-clamp-2 leading-6', active ? 'text-white/80' : 'text-slate-600')}>{c.lastMessageText || 'لا توجد رسائل بعد'}</div>
                <div className="mt-3 flex items-center gap-2 flex-wrap">
                  <span className={cn('px-2 py-1 rounded-full text-[11px] font-black', actionStateClass(actionState.tone, active))} title={actionState.hint}>{actionState.label}</span>
                  <span className={cn('px-2 py-1 rounded-full text-[11px] font-black', active ? 'bg-white/10 text-white border border-white/10' : temperature.className)} title={temperature.hint}>{temperature.label}</span>
                  {slaInfo && <span className={cn('px-2 py-1 rounded-full text-[11px] font-black', slaClass(slaInfo.level, active))} title={slaInfo.hint}><Clock size={11} className="inline ml-1" /> {slaInfo.label}</span>}
                  {!!Number(c.unreadCount || 0) && <span className={cn('px-2 py-1 rounded-full text-[11px] font-black', active ? 'bg-rose-500 text-white' : 'bg-rose-50 text-rose-700 border border-rose-100')}>غير مقروء</span>}
                </div>
                <div className="mt-3 flex items-center justify-between text-[11px]">
                  <span className={cn('px-2 py-1 rounded-full', c.mode === 'human' || c.status === 'needs_support' ? 'bg-amber-100 text-amber-700' : selectedPhone === (c.phone || c.id) ? 'bg-white/10 text-white' : 'bg-emerald-50 text-emerald-700')}>{statusLabel(c)}</span>
                  <span className={selectedPhone === (c.phone || c.id) ? 'text-white/50' : 'text-slate-400'}><bdi dir="ltr">{formatTime(c.lastMessageAt)}</bdi></span>
                </div>
              </button>
              );
            }) : <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-3"><MessageCircle size={42} /><div className="font-bold">لا توجد محادثات مطابقة</div></div>}
          </div>
        </section>

        <section className="rounded-[1.5rem] bg-white border border-slate-100 shadow-md overflow-hidden flex flex-col min-h-[78vh] xl:min-h-[820px]">
          {selected ? (
            <>
              <div className="p-5 border-b border-slate-100 flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-gradient-to-l from-white to-slate-50">
                <div>
                  <div className="text-xl font-black flex items-center gap-2"><MessageCircle className="text-emerald-600" /> {selected.customerName || 'عميل واتساب'}</div>
                  <div className="text-sm text-slate-500 mt-1 direction-ltr text-left">+{selected.phone}</div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className={cn('inline-flex rounded-full px-3 py-1 text-xs font-black', actionStateClass(selectedActionState.tone))} title={selectedActionState.hint}>{selectedActionState.label}</span>
                    <span className={cn('inline-flex rounded-full px-3 py-1 text-xs font-black', selectedTemperature.className)} title={selectedTemperature.hint}>حرارة العميل: {selectedTemperature.label}</span>
                    {selectedSlaInfo && <span className={cn('inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-black', slaClass(selectedSlaInfo.level))} title={selectedSlaInfo.hint}><Clock size={12} /> {selectedSlaInfo.label}</span>}
                    <span className="inline-flex rounded-full bg-slate-100 text-slate-500 px-3 py-1 text-xs font-black">{selected.mode === 'human' ? 'الوضع اليدوي' : 'وضع البوت'}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button onClick={() => setMode('human')} className={cn('px-4 py-2 rounded-2xl text-sm font-bold border transition', selected.mode === 'human' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white hover:bg-amber-50 border-slate-200 text-slate-600')}><Headphones size={16} className="inline ml-1" /> استلام يدوي</button>
                  <button onClick={() => setMode('bot')} className={cn('px-4 py-2 rounded-2xl text-sm font-bold border transition', selected.mode !== 'human' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white hover:bg-emerald-50 border-slate-200 text-slate-600')}><Bot size={16} className="inline ml-1" /> إرجاع للبوت</button>
                  <button onClick={requestRating} disabled={requestingRating} title="أرسله بعد ما يوصل الطلب، والعميل يقيّم برد 1/2/3" className="px-4 py-2 rounded-2xl text-sm font-bold border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-700 disabled:opacity-50">{requestingRating ? <Loader2 size={16} className="inline ml-1 animate-spin" /> : <Star size={14} className="inline-block align-[-2px]" aria-hidden="true" />} اطلب تقييم</button>
                  <button onClick={closeConversation} className="px-4 py-2 rounded-2xl text-sm font-bold border border-slate-200 bg-white hover:bg-slate-50 text-slate-600"><CheckCircle2 size={16} className="inline ml-1" /> إغلاق</button>
                </div>
              </div>

              <div className="border-b border-slate-100 bg-white px-5 py-3">
                <div className={cn('mb-3 rounded-3xl border p-4', selectedTempTimeline.alert ? 'border-rose-100 bg-rose-50' : 'border-slate-100 bg-slate-50')}>
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-black text-slate-500">خط زمني لحرارة العميل · تحليل من الداتا الموجودة فقط</div>
                      <div className="mt-1 text-sm font-black text-slate-900">الحرارة الآن {selectedTempTimeline.last}/100 · العميل {selectedTempTimeline.trend}</div>
                    </div>
                    {selectedTempTimeline.alert && <span className="rounded-full bg-rose-600 px-3 py-1 text-xs font-black text-white">إنذار قبل الغضب</span>}
                  </div>
                  <div className="mt-3 flex items-end gap-2 overflow-x-auto pb-1">
                    {selectedTempTimeline.points.map((point) => (
                      <div key={point.id} className="min-w-[54px] text-center">
                        <div className={cn('mx-auto w-4 rounded-full', point.score >= 75 ? 'bg-rose-500' : point.score >= 55 ? 'bg-amber-400' : 'bg-emerald-400')} style={{ height: `${Math.max(18, Math.round(point.score * 0.72))}px` }} />
                        <div className="mt-1 text-[11px] font-bold text-slate-400">{point.direction === 'outbound' ? 'رد' : 'عميل'}</div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3 items-center rounded-3xl border border-emerald-100 bg-gradient-to-l from-emerald-50 to-white p-4">
                  <div>
                    <div className="flex items-center gap-2 text-[11px] font-black text-emerald-700">
                      <Sparkles size={14} />
                      <span>تشخيص المحادثة قبل الرد</span>
                    </div>
                    <div className="mt-1 text-sm font-black text-slate-900">
                      {selectedTemperature.label} · {selectedActionState.label || 'محادثة طبيعية'} · {selectedSlaInfo?.label || 'لا يوجد انتظار حرج'}
                    </div>
                    <p className="mt-1 text-xs font-bold leading-6 text-slate-500">
                      {selectedSmartReplies[0]?.meta || selectedActionState.hint || 'اختر ردًا ذكيًا أو اكتب ردك بنفسك حسب سياق العميل.'}
                    </p>
                  </div>
                  {selectedSmartReplies[0] && (
                    <button
                      type="button"
                      onClick={() => applySmartReply(selectedSmartReplies[0])}
                      className="rounded-2xl bg-slate-950 px-4 py-3 text-xs font-black text-white hover:bg-slate-800 transition"
                    >
                      اعتمد أقوى رد
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-6 md:p-8 bg-[radial-gradient(circle_at_top_left,rgba(16,185,129,0.08),transparent_30%),linear-gradient(180deg,#f8fafc,#ffffff)] space-y-4 scroll-smooth">
                {messages.map((m) => {
                  const inbound = m.direction === 'inbound';
                  return (
                    <motion.div key={m.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={cn('flex', inbound ? 'justify-start' : 'justify-end')}>
                      <div className={cn('max-w-[92%] md:max-w-[86%] rounded-[1.5rem] px-5 py-4 shadow-sm border', inbound ? 'bg-white text-slate-800 border-slate-100 rounded-tl-md' : 'bg-slate-900 text-white border-slate-900 rounded-tr-md')}>
                        <div className="whitespace-pre-wrap leading-8 text-[15px]">{m.text}</div>
                        <div className={cn('mt-3 flex flex-wrap items-center gap-2 text-[11px]', inbound ? 'text-slate-400' : 'text-white/60')}>
                          <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-1', inbound ? 'bg-slate-100 text-slate-500' : 'bg-white/10 text-white/70')}><Clock size={11} /> <bdi dir="ltr">{formatTime(m.createdAt)}</bdi></span>
                          {inbound ? <span className="inline-flex rounded-full bg-sky-50 text-sky-700 px-2 py-1 font-black">رسالة عميل</span> : <span className="inline-flex rounded-full bg-white/10 px-2 py-1 font-black">{m.sentBy === 'bot' ? 'رد تلقائي' : 'رد موظف'}</span>}
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
                <div ref={endRef} />
              </div>

              <div className="p-4 border-t border-slate-100 bg-white space-y-3">
                <div className="rounded-3xl border border-slate-100 bg-slate-50/70 p-3 space-y-3">
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                    <div className="flex items-center gap-2 font-black text-slate-800"><Zap size={16} className="text-amber-500" /> الردود السريعة</div>
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-2 rounded-2xl bg-white border border-slate-100 px-3 py-2 flex-1 md:w-72">
                        <Search size={16} className="text-slate-400" />
                        <input value={quickReplySearch} onChange={(e) => setQuickReplySearch(e.target.value)} placeholder="بحث ذكي: دفع، تتبع، اعتذار..." className="max-md:!min-h-[44px] bg-transparent outline-none flex-1 text-xs" />
                      </div>
                      <button onClick={startNewQuickReply} className="shrink-0 rounded-2xl bg-slate-900 hover:bg-slate-50 border border-slate-200 text-slate-800 text-white px-3 py-2 text-xs font-black flex items-center gap-1"><Plus size={14} /> إضافة</button>
                    </div>
                  </div>

                  {selectedSmartReplies.length > 0 && (
                    <div className="rounded-3xl border border-emerald-100 bg-white p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-black text-emerald-700"><Sparkles size={14} /> ردود ذكية حسب العميل</div>
                        <span className="text-[11px] font-black text-slate-400">اضغط على التصنيف لعرض الرسالة كاملة</span>
                      </div>
                      <div className="flex gap-2 overflow-x-auto pb-1 custom-scrollbar">
                        {selectedSmartReplies.map((item) => (
                          <button key={item.id} type="button" onClick={() => toggleSmartReply(item)} className={cn('shrink-0 rounded-2xl border px-3 py-2 text-right transition shadow-sm', activeSmartReplyId === item.id ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-slate-50 border-slate-100 text-slate-700 hover:bg-white')}>
                            <div className="text-xs font-black">{item.title}</div>
                            <div className="mt-0.5 max-w-[180px] truncate text-[11px] font-bold text-slate-400">{item.meta}</div>
                          </button>
                        ))}
                      </div>
                      {activeSmartReply && (
                        <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3">
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <div className="text-xs font-black text-slate-800">{activeSmartReply.title}</div>
                            <button type="button" onClick={() => applySmartReply(activeSmartReply)} className="rounded-xl bg-slate-900 px-3 py-1.5 text-[11px] font-black text-white hover:bg-slate-800">اعتماد الرد</button>
                          </div>
                          <div className="whitespace-pre-wrap text-xs font-bold leading-6 text-slate-600">{activeSmartReply.text}</div>
                        </div>
                      )}
                    </div>
                  )}

                  {quickReplyEditorOpen && (
                    <div ref={quickReplyEditorRef} className="rounded-3xl bg-white border border-slate-100 p-3 space-y-2">
                      <div className="grid grid-cols-1 md:grid-cols-[180px_minmax(0,1fr)] gap-2">
                        <input ref={quickReplyTitleInputRef} value={quickReplyForm.title} onChange={(e) => { setQuickReplyForm((prev) => ({ ...prev, title: e.target.value })); if (quickReplyFormError) setQuickReplyFormError(''); }} placeholder="اسم الزر" className={cn('rounded-2xl border bg-slate-50 px-3 py-2 outline-none focus:ring-2 focus:ring-emerald-500/20 text-sm', quickReplyFormError && !quickReplyForm.title.trim() ? 'border-rose-300 ring-2 ring-rose-100' : 'border-slate-200')} />
                        <textarea value={quickReplyForm.text} onChange={(e) => { setQuickReplyForm((prev) => ({ ...prev, text: e.target.value })); if (quickReplyFormError) setQuickReplyFormError(''); }} placeholder="نص الرد السريع" className={cn('min-h-[74px] rounded-2xl border bg-slate-50 px-3 py-2 outline-none focus:ring-2 focus:ring-emerald-500/20 text-sm leading-6', quickReplyFormError && !quickReplyForm.text.trim() ? 'border-rose-300 ring-2 ring-rose-100' : 'border-slate-200')} />
                      </div>
                      {quickReplyFormError && (
                        <div className="rounded-2xl border border-rose-100 bg-rose-50 px-3 py-2 text-xs font-black text-rose-700 flex items-center gap-2">
                          <AlertCircle size={14} />
                          <span>{quickReplyFormError}</span>
                        </div>
                      )}
                      <div className="flex justify-end gap-2">
                        <button onClick={() => { setQuickReplyEditorOpen(false); setEditingQuickReplyId(null); setQuickReplyForm({ title: '', text: '' }); setQuickReplyFormError(''); }} className="rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-600 px-3 py-2 text-xs font-black flex items-center gap-1"><X size={14} /> إلغاء</button>
                        <button onClick={saveQuickReplyFromForm} className="rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 text-xs font-black flex items-center gap-1"><Save size={14} /> حفظ</button>
                      </div>
                    </div>
                  )}

                  <div className="flex gap-2 overflow-x-auto pb-1 custom-scrollbar">
                    {filteredQuickReplies.length ? filteredQuickReplies.map((q) => (
                      <div key={`${q.id}-${q.title}`} className="shrink-0 flex items-center gap-1 rounded-2xl bg-white border border-slate-100 px-2 py-1.5 shadow-sm">
                        <button onClick={() => applyQuickReply(q.text)} className="px-2 py-1 text-xs font-bold text-slate-700 hover:text-emerald-700 max-w-[190px] truncate" title={q.text}>{q.title}</button>
                        <button onClick={() => startEditQuickReply(q)} className="p-1 rounded-lg hover:bg-slate-100 text-slate-400" title="تعديل"><Pencil size={13} /></button>
                        <button onClick={() => deleteQuickReply(q)} className="p-1 rounded-lg hover:bg-rose-50 text-rose-400" title="حذف"><Trash2 size={13} /></button>
                      </div>
                    )) : <div className="text-xs font-bold text-slate-400 px-2 py-2">لا توجد ردود مطابقة للبحث.</div>}
                  </div>
                </div>
                <div className="flex flex-col md:flex-row items-stretch md:items-end gap-3">
                  <textarea value={replyText} onChange={(e) => setReplyText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) sendReply(); }} placeholder="اكتب ردك هنا... Ctrl/⌘ + Enter للإرسال" className="flex-1 min-h-[96px] max-h-56 rounded-3xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-400 text-sm leading-6" />
                  <button onClick={() => sendReply()} disabled={sending || !replyText.trim()} className="h-14 md:h-[96px] px-7 rounded-3xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-black shadow-sm border border-slate-200 shadow-emerald-200 transition flex items-center justify-center gap-2"><Send size={18} /> إرسال</button>
                </div>
              </div>
            </>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-4"><MessageCircle size={56} /><div className="font-black text-xl">اختر محادثة للبدء</div></div>
          )}
        </section>

      </div>
    </div>
  );
}
