import 'dotenv/config';
import process from 'node:process';
import path from 'node:path';
import fs from 'node:fs';
import qrcode from 'qrcode-terminal';
import pino from 'pino';
import makeWASocket, {
  Browsers,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
} from 'baileys';
import { openAuthStore } from './auth-store.mjs';
import {
  backoffMs,
  clampNumber,
  classifyClose,
  digits,
  formatPairingCode,
  isIgnoredChat,
  isLidJid,
  isMediaType,
  jidUser,
  maskPhone,
  messageText,
  messageType,
  normalizeWhatsAppPhone,
  outboundAliasKeys,
  outboundPhoneCandidates,
  parseBoolean,
  phoneFromJid,
  timestampSeconds,
} from './lib.mjs';

// 2.x: the bridge talks to WhatsApp directly over its own connection (Baileys). The
// 1.x bridge drove WhatsApp Web inside a hidden Chrome; every WhatsApp Web update broke
// it (1,562 "Socket" crashes, 10,000+ restarts since July 2026), and each forced Chrome
// kill risked the saved session. Nothing here depends on WhatsApp Web's page anymore.
const VERSION = '2.0.0';
// The session folder holds the device keys: everything this process creates is
// readable by this Mac user only (SQLite's -wal/-shm files included).
process.umask(0o077);
const baseUrl = String(process.env.ALTURATH_BRIDGE_BASE_URL || '').trim().replace(/\/$/, '');
const secret = String(process.env.WHATSAPP_BRIDGE_SECRET || '').trim();
const deviceId = String(process.env.WHATSAPP_BRIDGE_DEVICE_ID || 'alturath-mac-main').trim();
const sessionPath = path.resolve(process.cwd(), String(process.env.WHATSAPP_SESSION_PATH || '.session'));
const lockPath = path.join(sessionPath, 'alturath-bridge.lock');
const authDbPath = path.join(sessionPath, 'alturath-whatsapp-auth.sqlite');
const sentJournalPath = path.join(sessionPath, 'alturath-sent-outbox.json');
const phoneAliasPath = path.join(sessionPath, 'alturath-lid-phone-aliases.json');
const accountPath = path.join(sessionPath, 'alturath-account.json');
const qrHtmlPath = path.join(sessionPath, 'latest-qr.html');
const pollIntervalMs = clampNumber(process.env.WHATSAPP_POLL_INTERVAL_MS, 500, 10000, 1200);
const idlePollMs = clampNumber(process.env.WHATSAPP_IDLE_POLL_MS, 5000, 120000, 20000);
const burstWindowMs = clampNumber(process.env.WHATSAPP_BURST_WINDOW_MS, 15000, 600000, 120000);
const startupHistoryGraceMs = clampNumber(process.env.WHATSAPP_STARTUP_HISTORY_GRACE_SECONDS, 0, 1800, 120) * 1000;
const maxAutoOutboxAgeMs = clampNumber(process.env.WHATSAPP_MAX_AUTO_OUTBOX_AGE_MINUTES, 1, 1440, 15) * 60 * 1000;
const markRead = parseBoolean(process.env.WHATSAPP_MARK_READ, true);

// An unlinked bridge shows QR codes for this many link windows (about 2.7 minutes each),
// then waits quietly until someone opens the console's WhatsApp page, presses
// re-link, or asks for a phone-number code. The old bridge cycled codes for days.
const LINK_WINDOWS_PER_REQUEST = 3;
// A phone-number code stays valid only while its link window is open, so that window
// is stretched: 60 s per WhatsApp reference instead of 20 s.
const PAIRING_QR_TIMEOUT_MS = 60_000;
// Heartbeats: every minute when working, faster while a link is pending so a click in
// the console reaches this Mac within seconds.
const HEARTBEAT_READY_MS = 60_000;
const HEARTBEAT_LINKING_MS = 15_000;
// Unlinked and nobody scanning: still often enough that opening the console's
// WhatsApp page brings a live QR within about half a minute.
const HEARTBEAT_IDLE_MS = 30_000;
const SELF_HEAL_POLL_FAILURES = 20;

if (!baseUrl.startsWith('https://') || !secret || secret.length < 64) {
  console.error('❌ ملف .env غير مكتمل. يلزم رابط HTTPS وسر بطول 64 حرفاً على الأقل.');
  process.exit(1);
}

const logger = pino({ level: String(process.env.WHATSAPP_LOG_LEVEL || 'error') });

let sock = null;
let socketGeneration = 0;
let ready = false;
let shuttingDown = false;
let needsAuthScan = false;   // no linked session: a QR scan or a phone-number code is needed
let authReason = '';         // never_linked | logged_out
let linkWindowsLeft = 0;     // link windows still allowed before going idle
let linkIdle = false;        // unlinked and waiting quietly for a request
let pendingPairingPhone = ''; // a phone-number code was asked for this window
let pairingCode = '';
let pairingCodeAt = 0;
let pendingQr = '';
let pendingQrAt = 0;
let pendingQrArt = '';
let pollFailures = 0;
let lastPollOkAt = 0;
let reconnectAttempt = 0;
let reconnectTimer = null;
let pollTimer = null;
let heartbeatTimer = null;
let watchdogTimer = null;
let accountDigits = '';
let lastAccount = digits(readJson(accountPath)?.account);
let polling = false;
let burstUntil = 0;
const processStartedAt = Date.now();
const recentInboundIds = new Map();
const sentOutboxJournal = loadSentJournal();
const phoneAliasMap = loadPhoneAliasMap();
const numberLookupCache = new Map();   // phone -> { jid, at }
const recentSentMessages = new Map();  // message id -> content, for WhatsApp's resend requests
let store = null;   // opened only after this process holds the single-instance lock
let waVersion = null;

function wakeBridgePolling() {
  burstUntil = Date.now() + burstWindowMs;
}

// ---------------------------------------------------------------------------------
// Single instance: two bridges on one session make WhatsApp replace and then unlink it.

function acquireSingleInstanceLock() {
  fs.mkdirSync(sessionPath, { recursive: true });
  try {
    const fd = fs.openSync(lockPath, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    fs.closeSync(fd);
    return;
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    let existing = {};
    try {
      existing = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    } catch {
      fs.rmSync(lockPath, { force: true });
      return acquireSingleInstanceLock();
    }
    const pid = Number(existing?.pid || 0);
    if (pid > 0 && pid !== process.pid) {
      try {
        process.kill(pid, 0);
        console.error('❌ توجد نسخة أخرى من جسر واتساب تعمل حالياً. أوقفها قبل تشغيل نسخة جديدة.');
        process.exit(1);
      } catch {
        // The recorded process is gone: a stale lock.
      }
    }
    fs.rmSync(lockPath, { force: true });
    return acquireSingleInstanceLock();
  }
}

function releaseSingleInstanceLock() {
  try {
    const existing = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    if (Number(existing?.pid || 0) === process.pid) fs.rmSync(lockPath, { force: true });
  } catch {
    // Best-effort cleanup only.
  }
}

// ---------------------------------------------------------------------------------
// Small local files: sent-reply journal (no double sends after a crash), LID aliases,
// and the restaurant's own number (so a phone-number link needs no typing).

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function saveLastAccount(account) {
  if (!account || account === lastAccount) return;
  lastAccount = account;
  try { writeJsonAtomic(accountPath, { account, savedAt: new Date().toISOString() }); } catch {}
}

function loadSentJournal() {
  const entries = Array.isArray(readJson(sentJournalPath)?.entries) ? readJson(sentJournalPath).entries : [];
  return new Map(entries.filter((entry) => entry?.id).map((entry) => [String(entry.id), entry]));
}

function saveSentJournal() {
  try {
    const entries = Array.from(sentOutboxJournal.values())
      .sort((a, b) => Number(b.sentAt || 0) - Number(a.sentAt || 0))
      .slice(0, 3000);
    writeJsonAtomic(sentJournalPath, { version: 1, entries });
    sentOutboxJournal.clear();
    for (const entry of entries) sentOutboxJournal.set(String(entry.id), entry);
  } catch (error) {
    console.warn('⚠️ تعذر حفظ سجل منع تكرار الإرسال:', error?.message || error);
  }
}

function rememberSentOutbox(id, waMessageId = '') {
  sentOutboxJournal.set(String(id), { id: String(id), waMessageId: String(waMessageId || ''), sentAt: Date.now() });
  saveSentJournal();
}

function loadPhoneAliasMap() {
  const map = new Map();
  const entries = Array.isArray(readJson(phoneAliasPath)?.entries) ? readJson(phoneAliasPath).entries : [];
  for (const entry of entries) {
    const alias = digits(entry?.alias);
    const phone = normalizeWhatsAppPhone(entry?.phone);
    if (alias && phone && alias !== phone) map.set(alias, { alias, phone, updatedAt: Number(entry?.updatedAt || Date.now()) });
  }
  return map;
}

function savePhoneAliasMap() {
  try {
    const entries = Array.from(phoneAliasMap.values())
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
      .slice(0, 5000);
    writeJsonAtomic(phoneAliasPath, { version: 1, entries });
    phoneAliasMap.clear();
    for (const entry of entries) phoneAliasMap.set(String(entry.alias), entry);
  } catch (error) {
    console.warn('⚠️ تعذر حفظ ربط معرفات واتساب بالأرقام:', error?.message || error);
  }
}

function rememberPhoneAlias(aliasValue, phoneValue) {
  const alias = digits(aliasValue);
  const phone = normalizeWhatsAppPhone(phoneValue);
  if (!alias || !phone || alias === phone || alias.length < 6) return;
  const existing = phoneAliasMap.get(alias);
  if (existing?.phone === phone) {
    existing.updatedAt = Date.now();
    return;
  }
  phoneAliasMap.set(alias, { alias, phone, updatedAt: Date.now() });
  savePhoneAliasMap();
}

function rememberInbound(id) {
  if (!id) return false;
  if (recentInboundIds.has(id)) return true;
  recentInboundIds.set(id, Date.now());
  if (recentInboundIds.size > 3000) {
    const threshold = Date.now() - 6 * 60 * 60 * 1000;
    for (const [key, seenAt] of recentInboundIds) {
      if (seenAt < threshold || recentInboundIds.size > 2500) recentInboundIds.delete(key);
    }
  }
  return false;
}

// ---------------------------------------------------------------------------------
// The local QR page (open it on the Mac with: open "$WHATSAPP_SESSION_PATH/latest-qr.html").
// It is never opened automatically: the owner asked for no pop-ups.

function escapeHtml(text) {
  return String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function writeQrPage(body) {
  try {
    fs.mkdirSync(sessionPath, { recursive: true });
    fs.writeFileSync(qrHtmlPath, `<!doctype html>
<html lang="ar" dir="rtl">
<meta charset="utf-8">
<meta http-equiv="refresh" content="10">
<title>ربط واتساب التراث</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #fff; color: #000; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  main { text-align: center; }
  pre { direction: ltr; display: inline-block; margin: 16px auto; padding: 24px; background: #fff; color: #000; font-family: Menlo, Monaco, monospace; font-size: 14px; line-height: 0.9; letter-spacing: 0; border: 1px solid #ddd; }
  p { margin: 8px 0; font-size: 16px; }
  .code { direction: ltr; font-size: 40px; font-weight: 800; letter-spacing: 6px; }
</style>
<main>${body}</main>
</html>
`, { mode: 0o600 });
  } catch {
    // Cosmetic only.
  }
}

function refreshQrPage() {
  if (ready) {
    writeQrPage('<p>✅ تم ربط واتساب التراث والجسر جاهز.</p><p>يمكنك إغلاق هذه الصفحة.</p>');
    return;
  }
  const parts = [];
  if (pairingCode) {
    parts.push('<p>رمز الربط برقم الهاتف: في واتساب المطعم ← الأجهزة المرتبطة ← ربط جهاز ← الربط برقم الهاتف</p>');
    parts.push(`<p class="code">${escapeHtml(formatPairingCode(pairingCode))}</p>`);
  }
  if (pendingQrArt) {
    parts.push('<p>أو امسح الرمز من واتساب بزنس: الإعدادات &gt; الأجهزة المرتبطة &gt; ربط جهاز</p>');
    parts.push(`<pre>${escapeHtml(pendingQrArt)}</pre>`);
  }
  if (!parts.length) parts.push('<p>الجسر غير مربوط. افتح مركز الواتساب في لوحة التحكم ليظهر الرمز.</p>');
  parts.push('<p>الصفحة تتحدّث تلقائياً كل 10 ثوانٍ.</p>');
  writeQrPage(parts.join('\n'));
}

// ---------------------------------------------------------------------------------
// Server API (unchanged contract with server.ts).

async function bridgeFetch(route, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 20000);
  try {
    return await fetch(`${baseUrl}${route}`, {
      ...options,
      headers: {
        ...(options.body ? { 'content-type': 'application/json' } : {}),
        'x-whatsapp-bridge-secret': secret,
        ...(options.headers || {}),
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

function bridgeState() {
  if (shuttingDown) return 'offline';
  if (needsAuthScan) return 'needs_auth';
  return ready ? 'online' : 'starting';
}

let heartbeatInFlight = false;
let heartbeatQueued = false;
async function sendHeartbeat() {
  // One at a time; a change that arrives meanwhile (a new QR, a link code) is sent
  // right after instead of waiting for the next tick.
  if (heartbeatInFlight) { heartbeatQueued = true; return; }
  heartbeatInFlight = true;
  heartbeatQueued = false;
  try {
    const qrFresh = needsAuthScan && pendingQr && Date.now() - pendingQrAt < 90_000;
    const response = await bridgeFetch('/api/whatsapp/bridge/heartbeat', {
      method: 'POST',
      body: JSON.stringify({
        deviceId,
        state: bridgeState(),
        ready,
        needsAuthScan,
        authReason: needsAuthScan ? authReason : '',
        pollFailures,
        lastPollOkAt: lastPollOkAt ? new Date(lastPollOkAt).toISOString() : '',
        qr: qrFresh ? pendingQr : '',
        qrArt: qrFresh ? pendingQrArt : '',
        qrAt: qrFresh ? new Date(pendingQrAt).toISOString() : '',
        pairingCode: needsAuthScan ? pairingCode : '',
        pairingCodeAt: needsAuthScan && pairingCode ? new Date(pairingCodeAt).toISOString() : '',
        account: accountDigits,
        lastAccount,
        clientVersion: VERSION,
      }),
      timeoutMs: 12000,
    });
    const payload = await response.json().catch(() => ({}));
    if (shuttingDown) return;
    if (payload?.relinkRequested) {
      console.warn('🔑 وصل طلب إعادة ربط من لوحة التحكم — تجهيز ربط جديد.');
      void relink('relink_requested');
      return;
    }
    if (payload?.restartRequested) {
      console.log('🔄 وصل طلب إعادة تشغيل من لوحة التحكم — إعادة تشغيل الجسر الآن.');
      setTimeout(() => void shutdown('self-restart', 75), 300);
      return;
    }
    if (payload?.pairingRequested) {
      const phone = normalizeWhatsAppPhone(payload?.pairingPhone) || lastAccount;
      if (phone) requestPhoneLink(phone);
      else console.warn('⚠️ طُلب رمز ربط برقم الهاتف لكن رقم المطعم غير معروف.');
    } else if (payload?.qrWanted && needsAuthScan && linkIdle) {
      // The console's WhatsApp page is open: show a live QR again.
      startLinkWindows();
    }
    if (payload?.pendingOutbox === true) {
      wakeBridgePolling();
      void pollOutbox();
    }
  } catch (error) {
    if (!shuttingDown) console.warn('⚠️ تعذر إرسال نبضة الاتصال:', error?.message || error);
  } finally {
    heartbeatInFlight = false;
    if (heartbeatQueued && !shuttingDown) void sendHeartbeat();
  }
}

function heartbeatEveryMs() {
  if (!needsAuthScan) return HEARTBEAT_READY_MS;
  return linkIdle ? HEARTBEAT_IDLE_MS : HEARTBEAT_LINKING_MS;
}

let heartbeatEvery = 0;
function scheduleHeartbeats() {
  const every = heartbeatEveryMs();
  if (heartbeatTimer && every === heartbeatEvery) return;
  clearInterval(heartbeatTimer);
  heartbeatEvery = every;
  heartbeatTimer = setInterval(() => void sendHeartbeat(), every);
}

async function postInbound(message) {
  const response = await bridgeFetch('/api/whatsapp/bridge/inbound', {
    method: 'POST',
    body: JSON.stringify(message),
    timeoutMs: 30000,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Inbound ${response.status}: ${JSON.stringify(payload).slice(0, 500)}`);
  // The server queues its reply before answering, so fetch it right away.
  wakeBridgePolling();
  void pollOutbox();
  return payload;
}

async function getNextOutbound() {
  const response = await bridgeFetch('/api/whatsapp/bridge/outbox/next', { method: 'GET', timeoutMs: 15000 });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Outbox ${response.status}: ${JSON.stringify(payload).slice(0, 500)}`);
  return payload.message || null;
}

async function ackOutbound(id, result) {
  const response = await bridgeFetch(`/api/whatsapp/bridge/outbox/${encodeURIComponent(id)}/ack`, {
    method: 'POST',
    body: JSON.stringify(result),
    timeoutMs: 15000,
  });
  if (!response.ok) {
    const payload = await response.text().catch(() => '');
    throw new Error(`Ack ${response.status}: ${payload.slice(0, 500)}`);
  }
}

// ---------------------------------------------------------------------------------
// Numbers and LIDs. WhatsApp increasingly addresses chats by an internal "LID" instead
// of the phone number; the server always works with phone numbers.

async function phoneForJid(jid, altJid = '') {
  const direct = phoneFromJid(jid) || phoneFromJid(altJid);
  if (direct) {
    if (isLidJid(jid)) rememberPhoneAlias(jidUser(jid), direct);
    return direct;
  }
  if (!isLidJid(jid)) return '';
  const known = phoneAliasMap.get(jidUser(jid));
  if (known?.phone) return known.phone;
  try {
    const pn = await sock?.signalRepository?.lidMapping?.getPNForLID?.(jid);
    const phone = phoneFromJid(pn);
    if (phone) rememberPhoneAlias(jidUser(jid), phone);
    return phone;
  } catch {
    return '';
  }
}

async function resolveOutboundPhone(value) {
  for (const key of outboundAliasKeys(value)) {
    const match = phoneAliasMap.get(key);
    if (match?.phone) return match.phone;
  }
  const clean = digits(value);
  const normalized = normalizeWhatsAppPhone(value);
  const looksLikeKuwaitPhone = normalized.length === 11 && normalized.startsWith('965');
  if (clean && !looksLikeKuwaitPhone) {
    const phone = await phoneForJid(`${clean}@lid`);
    if (phone) return phone;
  }
  return normalized;
}

async function lookupWhatsAppJid(phone) {
  const cached = numberLookupCache.get(phone);
  if (cached && Date.now() - cached.at < 24 * 60 * 60 * 1000) return cached.jid;
  const results = await sock.onWhatsApp(phone);
  const hit = Array.isArray(results) ? results.find((item) => item?.exists) : null;
  const jid = hit?.jid ? String(hit.jid) : '';
  numberLookupCache.set(phone, { jid, at: Date.now() });
  if (numberLookupCache.size > 5000) numberLookupCache.delete(numberLookupCache.keys().next().value);
  return jid;
}

// ---------------------------------------------------------------------------------
// Outbound replies.

function outboxCreatedTimeMs(item) {
  const raw = item?.createdAt || item?.queuedAt || item?.updatedAt;
  if (!raw) return 0;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function isAutoOutboxItem(item) {
  const sentBy = String(item?.sentBy || '').toLowerCase();
  const source = String(item?.source || '').toLowerCase();
  if (sentBy && !['bot', 'auto', 'whatsapp'].includes(sentBy)) return false;
  return !source || source === 'auto_reply' || source === 'whatsapp' || source === 'bot';
}

const recentBotSendTexts = new Map();   // normalized text -> sentAt
const BOT_ECHO_WINDOW_MS = 3 * 60 * 1000;
function normalizeEchoText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}
function rememberBotSendText(text) {
  const now = Date.now();
  for (const [key, at] of recentBotSendTexts) if (now - at > BOT_ECHO_WINDOW_MS) recentBotSendTexts.delete(key);
  const key = normalizeEchoText(text);
  if (key) recentBotSendTexts.set(key, now);
}
function isRecentBotSendText(text) {
  const at = recentBotSendTexts.get(normalizeEchoText(text));
  return Boolean(at && Date.now() - at <= BOT_ECHO_WINDOW_MS);
}

function rememberSentMessage(id, content) {
  if (!id || !content) return;
  recentSentMessages.set(id, content);
  if (recentSentMessages.size > 500) recentSentMessages.delete(recentSentMessages.keys().next().value);
}

async function deliverOutbound(item) {
  const to = await resolveOutboundPhone(item?.to);
  const body = String(item?.body || '').trim();
  if (!item?.id || !to || !body) {
    if (item?.id) await ackOutbound(item.id, { ok: false, error: 'invalid_outbox_payload' });
    return;
  }

  const createdMs = outboxCreatedTimeMs(item);
  if (createdMs && isAutoOutboxItem(item) && Date.now() - createdMs > maxAutoOutboxAgeMs) {
    await ackOutbound(item.id, { ok: false, retry: false, error: 'stale_auto_outbox_dropped' });
    console.warn(`⚠️ تم إسقاط رد تلقائي قديم من الطابور إلى ${maskPhone(to)} بدون إرساله.`);
    return;
  }

  const journalEntry = sentOutboxJournal.get(String(item.id));
  if (journalEntry) {
    await ackOutbound(item.id, { ok: true, waMessageId: journalEntry.waMessageId || '' });
    console.log(`✅ تم تثبيت رسالة ${item.id} المرسلة سابقاً من دون تكرارها.`);
    return;
  }

  const candidates = outboundPhoneCandidates(to);
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      if (!ready || !sock) throw new Error('واتساب غير متصل');
      let jid = '';
      for (const candidate of candidates) {
        jid = await lookupWhatsAppJid(candidate).catch(() => '');
        if (jid) break;
      }
      if (!jid) throw new Error(`الرقم ${maskPhone(to)} غير مسجل في واتساب`);
      // Register the text before sending, so the echo of this very reply is never
      // mistaken for a manual reply from the restaurant phone.
      rememberBotSendText(body);
      const sent = await sock.sendMessage(jid, { text: body });
      const waMessageId = String(sent?.key?.id || '');
      rememberSentMessage(waMessageId, sent?.message);
      rememberSentOutbox(item.id, waMessageId);
      if (waMessageId) rememberInbound(waMessageId);
      await ackOutbound(item.id, { ok: true, waMessageId });
      console.log(`✅ تم إرسال الرد إلى ${maskPhone(to)}`);
      return;
    } catch (error) {
      lastError = error;
      console.warn(`⚠️ فشل الإرسال إلى ${maskPhone(to)} — المحاولة ${attempt}/3:`, error?.message || error);
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }

  await ackOutbound(item.id, {
    ok: false,
    retry: Number(item?.attempts || 0) < 4,
    error: String(lastError?.message || lastError || 'send_failed').slice(0, 900),
  });
}

async function pollOutbox() {
  if (!ready || polling || shuttingDown) return;
  polling = true;
  try {
    for (let i = 0; i < 10 && ready && !shuttingDown; i += 1) {
      const item = await getNextOutbound();
      pollFailures = 0;
      lastPollOkAt = Date.now();
      if (!item) break;
      wakeBridgePolling();
      await deliverOutbound(item);
    }
  } catch (error) {
    // Counted, not just logged: repeated failures mean replies are piling up unsent.
    pollFailures += 1;
    console.warn('⚠️ تعذر قراءة طابور الردود:', error?.message || error);
  } finally {
    polling = false;
  }
}

function schedulePolling() {
  clearTimeout(pollTimer);
  const next = () => {
    const delay = Date.now() < burstUntil ? pollIntervalMs : idlePollMs;
    pollTimer = setTimeout(async () => {
      await pollOutbox();
      if (!shuttingDown) next();
    }, delay);
  };
  next();
}

// ---------------------------------------------------------------------------------
// Inbound messages.

async function handleInboundMessage(msg) {
  if (!ready || shuttingDown || !msg?.key) return;
  const key = msg.key;
  const remoteJid = String(key.remoteJid || '');
  if (!remoteJid || isIgnoredChat(remoteJid)) return;   // groups, status, lists, channels

  const content = normalizeMessageContent(msg.message);
  const type = messageType(content);
  if (!type) return;   // edits, reactions, key exchange: nothing to answer
  const text = messageText(content);
  const messageId = String(key.id || '').trim();
  const sentAtMs = timestampSeconds(msg.messageTimestamp) * 1000;
  // Messages from well before this process started were handled by the previous one.
  if (sentAtMs && sentAtMs < processStartedAt - startupHistoryGraceMs) return;

  wakeBridgePolling();

  // A reply typed on the restaurant phone: tell the server so it pauses the bot for
  // that customer instead of answering alongside the owner.
  if (key.fromMe) {
    const peer = await phoneForJid(remoteJid, key.remoteJidAlt);
    if (!peer || peer === accountDigits) return;
    if (rememberInbound(messageId)) return;
    if (!text) return;
    if (isRecentBotSendText(text)) return;   // echo of the bot's own reply
    console.log(`📤 رد يدوي من جهاز المطعم إلى ${maskPhone(peer)} — تسجيل وإيقاف البوت مؤقتًا.`);
    await postInbound({
      from: peer,
      text,
      type,
      fromMe: true,
      messageId,
      raw: { timestamp: timestampSeconds(msg.messageTimestamp), type, ingestSource: 'baileys:fromMe' },
    });
    return;
  }

  const from = await phoneForJid(remoteJid, key.remoteJidAlt);
  if (!from) {
    console.warn('⚠️ تم تجاهل رسالة واردة لأن رقم المرسل غير متاح من واتساب.');
    return;
  }
  if (from === accountDigits) return;
  if (rememberInbound(messageId)) return;

  console.log(`📩 رسالة من ${maskPhone(from)} type=${type} textLength=${text.length}`);
  if (markRead) await Promise.resolve(sock?.readMessages?.([key])).catch(() => {});

  await postInbound({
    from,
    text,
    type,
    contactName: String(msg.pushName || '').trim(),
    messageId,
    raw: {
      from: remoteJid,
      timestamp: timestampSeconds(msg.messageTimestamp),
      type,
      hasMedia: isMediaType(type),
      ingestSource: 'baileys',
    },
  });
}

// ---------------------------------------------------------------------------------
// Connection lifecycle.

async function resolveWaVersion() {
  if (waVersion) return waVersion;
  try {
    const latest = await Promise.race([
      fetchLatestBaileysVersion(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 8000)),
    ]);
    if (Array.isArray(latest?.version)) waVersion = latest.version;
  } catch {
    // The library's bundled version is a fine fallback.
  }
  return waVersion;
}

function clearLinkCodes() {
  pendingQr = '';
  pendingQrArt = '';
  pendingQrAt = 0;
  pairingCode = '';
  pairingCodeAt = 0;
}

function setNeedsAuth(reason) {
  needsAuthScan = true;
  authReason = reason;
  ready = false;
  scheduleHeartbeats();
}

function startLinkWindows() {
  linkWindowsLeft = LINK_WINDOWS_PER_REQUEST;
  linkIdle = false;
  scheduleHeartbeats();
  if (!sock) void connect();
}

function requestPhoneLink(phone) {
  if (!needsAuthScan) return;
  pendingPairingPhone = phone;
  linkWindowsLeft = LINK_WINDOWS_PER_REQUEST;
  linkIdle = false;
  scheduleHeartbeats();
  // A fresh socket gets the longer link window that a typed code needs.
  if (sock) endSocket();
  void connect();
}

// WhatsApp unlinked this device, or the owner asked for a new link: forget the dead
// session and offer a new link right away. No process restart, no Chrome to kill.
async function relink(reason) {
  if (reason === 'relink_requested' && sock && ready) {
    // The owner asked for it: remove this device from the restaurant phone's list too,
    // so dead entries never pile up against WhatsApp's linked-device limit.
    const current = sock;
    sock = null;
    socketGeneration += 1;
    ready = false;
    await Promise.race([current.logout().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 8000))]);
    try { current.end(undefined); } catch {}
  } else if (sock) {
    endSocket();
  }
  store.clear();
  accountDigits = '';
  clearLinkCodes();
  setNeedsAuth(reason === 'relink_requested' ? 'relink_requested' : 'logged_out');
  startLinkWindows();
  void sendHeartbeat();
}

function endSocket() {
  const current = sock;
  sock = null;
  socketGeneration += 1;   // events from the old socket are ignored from here on
  ready = false;
  try { current?.end?.(undefined); } catch {}
}

function scheduleReconnect(delayMs) {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => { reconnectTimer = null; void connect(); }, delayMs);
}

async function connect() {
  if (shuttingDown || sock) return;
  clearTimeout(reconnectTimer);
  const linked = store.isLinked();
  if (!linked) setNeedsAuth(authReason || 'never_linked');

  const version = await resolveWaVersion();
  if (shuttingDown || sock) return;
  const generation = ++socketGeneration;
  const pairingPhone = pendingPairingPhone;
  const socket = makeWASocket({
    ...(version ? { version } : {}),
    auth: { creds: store.state.creds, keys: makeCacheableSignalKeyStore(store.state.keys, logger) },
    logger,
    browser: Browsers.macOS('Chrome'),
    // Keep the restaurant phone receiving its own notifications.
    markOnlineOnConnect: false,
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
    shouldIgnoreJid: (jid) => isIgnoredChat(jid),
    connectTimeoutMs: 60_000,
    defaultQueryTimeoutMs: 60_000,
    ...(pairingPhone ? { qrTimeout: PAIRING_QR_TIMEOUT_MS } : {}),
    getMessage: async (msgKey) => recentSentMessages.get(String(msgKey?.id || '')),
  });
  sock = socket;
  let pairingRequested = false;

  socket.ev.on('creds.update', () => {
    try { store.saveCreds(); } catch (error) { console.error('❌ تعذر حفظ جلسة واتساب:', error?.message || error); }
  });

  socket.ev.on('connection.update', (update) => {
    if (generation !== socketGeneration) return;
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      setNeedsAuth(authReason || 'never_linked');
      pendingQr = String(qr);
      pendingQrAt = Date.now();
      qrcode.generate(pendingQr, { small: true }, (art) => {
        pendingQrArt = String(art || '');
        refreshQrPage();
      });
      if (pairingPhone && !pairingRequested) {
        pairingRequested = true;
        socket.requestPairingCode(pairingPhone).then((code) => {
          if (generation !== socketGeneration) return;
          pairingCode = String(code || '');
          pairingCodeAt = Date.now();
          console.log(`🔢 رمز ربط برقم الهاتف جاهز للرقم ${maskPhone(pairingPhone)}.`);
          refreshQrPage();
          void sendHeartbeat();
        }).catch((error) => {
          console.warn('⚠️ تعذر طلب رمز الربط برقم الهاتف:', error?.message || error);
        });
      }
      void sendHeartbeat();
    }

    if (connection === 'open') {
      const wasLinking = needsAuthScan;
      ready = true;
      needsAuthScan = false;
      authReason = '';
      linkIdle = false;
      linkWindowsLeft = 0;
      pendingPairingPhone = '';
      reconnectAttempt = 0;
      pollFailures = 0;
      lastPollOkAt = Date.now();
      clearLinkCodes();
      accountDigits = normalizeWhatsAppPhone(jidUser(socket.user?.id));
      saveLastAccount(accountDigits);
      refreshQrPage();
      console.log(`\n✅ بوت التراث جاهز${wasLinking ? ' (تم الربط)' : ''}. الرقم المرتبط: ${maskPhone(accountDigits) || '—'}\n`);
      scheduleHeartbeats();
      schedulePolling();
      void sendHeartbeat();
      void pollOutbox();
      return;
    }

    if (connection === 'close') {
      sock = null;
      ready = false;
      clearTimeout(pollTimer);
      if (shuttingDown) return;
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const kind = classifyClose(statusCode, { linked: store.isLinked() });
      const why = lastDisconnect?.error?.message || '';

      if (kind === 'logged_out') {
        console.error(`⚠️ واتساب فصل هذا الجهاز (code=${statusCode}). الجلسة القديمة لم تعد صالحة — تجهيز ربط جديد.`);
        void relink('logged_out');
        return;
      }
      if (kind === 'restart') {
        void connect();
        return;
      }
      if (kind === 'replaced') {
        console.error('⚠️ فتح عميل آخر نفس الجلسة. ننتظر 5 دقائق قبل المحاولة كي لا يفصل واتساب الاثنين.');
        scheduleReconnect(5 * 60 * 1000);
        return;
      }
      if (kind === 'link_timeout') {
        clearLinkCodes();
        pendingPairingPhone = '';
        linkWindowsLeft -= 1;
        if (linkWindowsLeft > 0) {
          scheduleReconnect(1000);
        } else {
          // Nobody is scanning. Wait quietly; the console wakes us when it is opened.
          linkIdle = true;
          scheduleHeartbeats();
          refreshQrPage();
          console.log('⏸ لم يُمسح الرمز. الجسر ينتظر فتح مركز الواتساب أو طلب ربط من لوحة التحكم.');
        }
        void sendHeartbeat();
        return;
      }
      reconnectAttempt += 1;
      const delay = backoffMs(reconnectAttempt);
      console.warn(`⚠️ انقطع اتصال واتساب (code=${statusCode ?? '—'} ${why}). إعادة الاتصال خلال ${Math.round(delay / 1000)} ث (محاولة ${reconnectAttempt}).`);
      void sendHeartbeat();
      scheduleReconnect(delay);
    }
  });

  socket.ev.on('messages.upsert', ({ messages, type }) => {
    if (generation !== socketGeneration) return;
    // 'notify' is live; 'append' also carries messages that arrived while this Mac was
    // offline (history sync is off, and our own sends are filtered as echoes).
    if (type !== 'notify' && type !== 'append') return;
    for (const msg of messages || []) {
      void handleInboundMessage(msg).catch((error) => {
        console.error('❌ تعذر تمرير الرسالة إلى برنامج التراث:', error?.message || error);
      });
    }
  });
}

// ---------------------------------------------------------------------------------
// Watchdog: only for a working link whose reply queue stays unreachable. Everything
// else (network drops, sleep, WhatsApp hiccups) is handled by reconnecting in place.

function watchdogTick() {
  if (shuttingDown || !ready) return;
  if (pollFailures >= SELF_HEAL_POLL_FAILURES) {
    console.warn(`🔁 تعذّر قراءة الطابور ${pollFailures} مرة — إعادة تشغيل ذاتية.`);
    setTimeout(() => void shutdown('self-restart', 75), 500);
  }
}

async function shutdown(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  ready = false;
  clearTimeout(pollTimer);
  clearInterval(heartbeatTimer);
  clearInterval(watchdogTimer);
  clearTimeout(reconnectTimer);
  console.log(`\nإيقاف آمن (${signal})...`);
  clearLinkCodes();   // a code from a stopped bridge would link nothing
  heartbeatInFlight = false;
  await Promise.race([sendHeartbeat(), new Promise((resolve) => setTimeout(resolve, 5000))]);
  // end(), never logout(): logout would unlink the device from the restaurant phone.
  const current = sock;
  sock = null;
  try { current?.end?.(undefined); } catch {}
  try { store?.saveCreds(); } catch {}
  store?.close();
  releaseSingleInstanceLock();
  process.exit(exitCode);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('exit', () => releaseSingleInstanceLock());
process.on('uncaughtException', (error) => {
  console.error('خطأ غير متوقع:', error);
  void shutdown('uncaughtException', 1);
});
// A rejected promise inside the WhatsApp library (a failed decrypt, a query that timed
// out while reconnecting) is not a reason to drop a working connection. Log it, at
// most once a minute per message, and carry on.
const recentRejections = new Map();
process.on('unhandledRejection', (error) => {
  const text = String(error?.message || error).slice(0, 200);
  const last = recentRejections.get(text) || 0;
  if (Date.now() - last > 60_000) {
    recentRejections.set(text, Date.now());
    console.warn('⚠️ Promise غير معالج (يستمر الجسر):', text);
  }
});

console.log(`تشغيل جسر واتساب التراث ${VERSION} (اتصال مباشر بدون متصفح)...`);
console.log(`السيرفر: ${baseUrl}`);
console.log(`مجلد الجلسة: ${sessionPath}`);
acquireSingleInstanceLock();
store = openAuthStore(authDbPath);
if (!store.isLinked()) {
  setNeedsAuth('never_linked');
  linkWindowsLeft = LINK_WINDOWS_PER_REQUEST;
}
scheduleHeartbeats();
watchdogTimer = setInterval(watchdogTick, 30_000);
void sendHeartbeat();
await connect();
