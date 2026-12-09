// Pure helpers for the bridge. No I/O here, so they can be tested without WhatsApp.

export function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

export function parseBoolean(value, fallback) {
  if (value == null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

export function digits(value) {
  return String(value || '').replace(/\D/g, '');
}

export function normalizeWhatsAppPhone(value) {
  const clean = digits(value);
  if (clean.length === 8 && /^[569]\d{7}$/.test(clean)) return `965${clean}`;
  return clean;
}

export function maskPhone(value) {
  const clean = normalizeWhatsAppPhone(value);
  if (!clean) return '';
  if (clean.length <= 4) return '***';
  return `${clean.slice(0, 3)}***${clean.slice(-2)}`;
}

// Numbers to try, in order, when a reply is addressed to a customer.
export function outboundPhoneCandidates(value) {
  const clean = digits(value);
  const candidates = [];
  const add = (candidate) => {
    const normalized = digits(candidate);
    if (normalized && !candidates.includes(normalized)) candidates.push(normalized);
  };
  add(clean);
  const last8 = clean.slice(-8);
  if (/^[569]\d{7}$/.test(last8)) {
    add(`965${last8}`);
    add(last8);
  }
  return candidates;
}

// Keys under which a LID alias of this number may have been remembered.
export function outboundAliasKeys(value) {
  const clean = digits(value);
  const keys = [];
  const add = (candidate) => {
    const normalized = digits(candidate);
    if (normalized && !keys.includes(normalized)) keys.push(normalized);
  };
  add(clean);
  add(normalizeWhatsAppPhone(value));
  const last8 = clean.slice(-8);
  if (/^[569]\d{7}$/.test(last8)) {
    add(last8);
    add(`965${last8}`);
  }
  return keys;
}

// "96550000000:12@s.whatsapp.net" -> user "96550000000", server "s.whatsapp.net".
export function jidUser(jid) {
  const raw = String(jid || '');
  const at = raw.indexOf('@');
  const user = at >= 0 ? raw.slice(0, at) : raw;
  return user.split(':')[0];
}

export function jidServer(jid) {
  const raw = String(jid || '');
  const at = raw.indexOf('@');
  return at >= 0 ? raw.slice(at + 1) : '';
}

export function phoneFromJid(jid) {
  const server = jidServer(jid);
  if (server !== 's.whatsapp.net' && server !== 'c.us') return '';
  return normalizeWhatsAppPhone(jidUser(jid));
}

export function isLidJid(jid) {
  return jidServer(jid) === 'lid';
}

// Chats the support bot never answers: groups, status, broadcast lists, channels.
export function isIgnoredChat(jid) {
  const raw = String(jid || '');
  const server = jidServer(raw);
  return raw === 'status@broadcast' || server === 'g.us' || server === 'broadcast' || server === 'newsletter';
}

// Content keys that carry nothing for the bot (edits, reactions, receipts of key
// exchange, poll votes). These never reach the server.
const IGNORED_CONTENT = new Set([
  'protocolMessage',
  'reactionMessage',
  'senderKeyDistributionMessage',
  'messageContextInfo',
  'pollUpdateMessage',
  'keepInChatMessage',
  'encReactionMessage',
  'encEventResponseMessage',
  'pinInChatMessage',
  'callLogMesssage',
]);

const TYPE_BY_CONTENT = {
  conversation: 'chat',
  extendedTextMessage: 'chat',
  imageMessage: 'image',
  videoMessage: 'video',
  ptvMessage: 'video',
  documentMessage: 'document',
  stickerMessage: 'sticker',
  locationMessage: 'location',
  liveLocationMessage: 'location',
  contactMessage: 'vcard',
  contactsArrayMessage: 'multi_vcard',
  buttonsResponseMessage: 'buttons_response',
  listResponseMessage: 'list_response',
  templateButtonReplyMessage: 'template_button_reply',
  interactiveResponseMessage: 'interactive_response',
  pollCreationMessage: 'poll_creation',
  pollCreationMessageV2: 'poll_creation',
  pollCreationMessageV3: 'poll_creation',
};

const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'ptt', 'document', 'sticker']);

// The first meaningful key of an (already unwrapped) message content.
export function contentKey(content) {
  if (!content || typeof content !== 'object') return '';
  for (const key of Object.keys(content)) {
    if (key === 'messageContextInfo' || key === 'senderKeyDistributionMessage') continue;
    if (content[key] == null) continue;
    return key;
  }
  return '';
}

// Server-facing type name (kept compatible with what the old bridge sent), or '' when
// the message carries nothing to answer.
export function messageType(content) {
  const key = contentKey(content);
  if (!key || IGNORED_CONTENT.has(key)) return '';
  if (key === 'audioMessage') return content.audioMessage?.ptt ? 'ptt' : 'audio';
  return TYPE_BY_CONTENT[key] || 'unknown';
}

export function isMediaType(type) {
  return MEDIA_TYPES.has(type);
}

export function messageText(content) {
  const c = content || {};
  return String(
    c.conversation
      || c.extendedTextMessage?.text
      || c.imageMessage?.caption
      || c.videoMessage?.caption
      || c.documentMessage?.caption
      || c.buttonsResponseMessage?.selectedDisplayText
      || c.templateButtonReplyMessage?.selectedDisplayText
      || c.listResponseMessage?.title
      || c.listResponseMessage?.singleSelectReply?.selectedRowId
      || c.interactiveResponseMessage?.body?.text
      || '',
  ).trim();
}

// WhatsApp sends messageTimestamp as a number, a string or a protobuf Long.
export function timestampSeconds(value) {
  if (value == null) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'object' && typeof value.toNumber === 'function') return value.toNumber();
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

// What a closed connection means for us. Codes are Baileys' DisconnectReason values.
//  logged_out: the phone unlinked this device (or WhatsApp refused it). The saved
//              session is dead; only a new link brings the bot back.
//  restart:    WhatsApp asks for an immediate reconnect (normal right after linking).
//  replaced:   another client opened the same session. Fighting back makes WhatsApp
//              unlink both, so wait before trying again.
//  link_timeout: no one scanned the QR / typed the code in time.
//  transient:  network, sleep, server hiccup: reconnect with backoff, keep the session.
export function classifyClose(statusCode, { linked }) {
  if (statusCode === 401 || statusCode === 403 || statusCode === 411) return 'logged_out';
  if (statusCode === 515) return 'restart';
  if (statusCode === 440) return 'replaced';
  if (!linked) return 'link_timeout';
  return 'transient';
}

// 2 s, 4 s, 8 s ... capped at 5 minutes, with a little jitter so a recovering network
// does not see a burst of identical retries.
export function backoffMs(attempt, random = Math.random) {
  const step = Math.max(1, Math.floor(attempt));
  const base = Math.min(5 * 60 * 1000, 2000 * 2 ** Math.min(step - 1, 8));
  return base + Math.floor(random() * 1000);
}

// WhatsApp shows the 8-character link code as XXXX-XXXX.
export function formatPairingCode(code) {
  const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}
