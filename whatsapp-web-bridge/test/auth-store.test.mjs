import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openAuthStore } from '../auth-store.mjs';

function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alturath-auth-'));
  return { dir, file: path.join(dir, 'auth.sqlite') };
}

test('a new store is not linked and survives a reopen', async () => {
  const { dir, file } = tempDb();
  try {
    const store = openAuthStore(file);
    assert.equal(store.isLinked(), false);
    store.state.creds.me = { id: '96555551234:3@s.whatsapp.net' };
    store.state.creds.account = { details: Buffer.from([1, 2, 3]) };
    store.saveCreds();
    await store.state.keys.set({
      'pre-key': { 1: { public: Buffer.from([9, 9]), private: Buffer.from([8, 8]) } },
      session: { 'a.0': Buffer.from('session-bytes') },
    });
    store.close();

    const again = openAuthStore(file);
    assert.equal(again.isLinked(), true);
    assert.ok(Buffer.isBuffer(again.state.creds.account.details));
    const keys = await again.state.keys.get('pre-key', ['1', '2']);
    assert.deepEqual(Object.keys(keys), ['1']);
    assert.ok(Buffer.isBuffer(keys['1'].public));
    const sessions = await again.state.keys.get('session', ['a.0']);
    assert.equal(Buffer.from(sessions['a.0']).toString(), 'session-bytes');

    // null deletes a key
    await again.state.keys.set({ 'pre-key': { 1: null } });
    assert.deepEqual(await again.state.keys.get('pre-key', ['1']), {});

    // clear() forgets the whole session
    again.clear();
    assert.equal(again.isLinked(), false);
    assert.deepEqual(await again.state.keys.get('session', ['a.0']), {});
    again.close();
    const cleared = openAuthStore(file);
    assert.equal(cleared.isLinked(), false);
    cleared.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('app-state sync keys come back as protobuf objects', async () => {
  const { dir, file } = tempDb();
  try {
    const store = openAuthStore(file);
    await store.state.keys.set({ 'app-state-sync-key': { k1: { keyData: Buffer.from([1, 2]) } } });
    const got = await store.state.keys.get('app-state-sync-key', ['k1']);
    assert.ok(got.k1);
    assert.equal(typeof got.k1.toJSON, 'function');
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
