import test from 'node:test';
import assert from 'node:assert/strict';
import {
  backoffMs,
  classifyClose,
  formatPairingCode,
  isIgnoredChat,
  maskPhone,
  messageText,
  messageType,
  normalizeWhatsAppPhone,
  outboundPhoneCandidates,
  phoneFromJid,
  timestampSeconds,
} from '../lib.mjs';

test('Kuwait numbers get the 965 prefix', () => {
  assert.equal(normalizeWhatsAppPhone('55551234'), '96555551234');
  assert.equal(normalizeWhatsAppPhone('+965 9555 1234'), '96595551234');
  assert.equal(normalizeWhatsAppPhone('12345678'), '12345678');
  assert.equal(maskPhone('96555551234'), '965***34');
});

test('outbound candidates try the full number, then the Kuwait forms', () => {
  assert.deepEqual(outboundPhoneCandidates('96555551234'), ['96555551234', '55551234']);
  assert.deepEqual(outboundPhoneCandidates('55551234'), ['55551234', '96555551234']);
});

test('phone numbers come only from phone JIDs', () => {
  assert.equal(phoneFromJid('96555551234:12@s.whatsapp.net'), '96555551234');
  assert.equal(phoneFromJid('123456789012345@lid'), '');
  assert.equal(phoneFromJid('120363000000@g.us'), '');
});

test('groups, status, broadcast lists and channels are ignored', () => {
  for (const jid of ['status@broadcast', '120363000000@g.us', '1234@broadcast', '1234@newsletter']) {
    assert.equal(isIgnoredChat(jid), true, jid);
  }
  assert.equal(isIgnoredChat('96555551234@s.whatsapp.net'), false);
  assert.equal(isIgnoredChat('123456789012345@lid'), false);
});

test('message types keep the names the server already knows', () => {
  assert.equal(messageType({ conversation: 'hi' }), 'chat');
  assert.equal(messageType({ extendedTextMessage: { text: 'hi' } }), 'chat');
  assert.equal(messageType({ audioMessage: { ptt: true } }), 'ptt');
  assert.equal(messageType({ audioMessage: {} }), 'audio');
  assert.equal(messageType({ imageMessage: { caption: 'x' } }), 'image');
  assert.equal(messageType({ locationMessage: {} }), 'location');
  assert.equal(messageType({ messageContextInfo: {}, conversation: 'hi' }), 'chat');
  // Nothing to answer.
  assert.equal(messageType({ reactionMessage: {} }), '');
  assert.equal(messageType({ protocolMessage: {} }), '');
  assert.equal(messageType(undefined), '');
});

test('text comes from the body or the caption', () => {
  assert.equal(messageText({ conversation: ' hello ' }), 'hello');
  assert.equal(messageText({ imageMessage: { caption: 'menu?' } }), 'menu?');
  assert.equal(messageText({ buttonsResponseMessage: { selectedDisplayText: 'نعم' } }), 'نعم');
  assert.equal(messageText({}), '');
});

test('timestamps accept numbers, strings and Long objects', () => {
  assert.equal(timestampSeconds(1700000000), 1700000000);
  assert.equal(timestampSeconds('1700000000'), 1700000000);
  assert.equal(timestampSeconds({ toNumber: () => 1700000000 }), 1700000000);
  assert.equal(timestampSeconds(null), 0);
});

test('a logout is told apart from a network drop', () => {
  assert.equal(classifyClose(401, { linked: true }), 'logged_out');
  assert.equal(classifyClose(403, { linked: true }), 'logged_out');
  assert.equal(classifyClose(411, { linked: true }), 'logged_out');
  assert.equal(classifyClose(515, { linked: false }), 'restart');
  assert.equal(classifyClose(440, { linked: true }), 'replaced');
  assert.equal(classifyClose(408, { linked: false }), 'link_timeout');
  assert.equal(classifyClose(428, { linked: true }), 'transient');
  assert.equal(classifyClose(undefined, { linked: true }), 'transient');
});

test('backoff grows and is capped at five minutes', () => {
  const none = () => 0;
  assert.equal(backoffMs(1, none), 2000);
  assert.equal(backoffMs(2, none), 4000);
  assert.equal(backoffMs(50, none), 5 * 60 * 1000);
});

test('pairing codes are shown as XXXX-XXXX', () => {
  assert.equal(formatPairingCode('abcd1234'), 'ABCD-1234');
  assert.equal(formatPairingCode('ABCD-1234'), 'ABCD-1234');
});
