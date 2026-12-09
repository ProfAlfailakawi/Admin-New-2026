// The WhatsApp session, kept in one SQLite file.
//
// The old bridge kept it inside a hidden Chrome profile. Every crash or forced kill
// could leave that profile half-written, and a broken profile meant a new QR scan.
// Here every change is one SQLite transaction (WAL, synchronous=FULL): a crash or a
// power cut leaves either the old state or the new one, never a torn mix.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BufferJSON, initAuthCreds, proto } from 'baileys';

export function openAuthStore(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS auth (
      kind TEXT NOT NULL,
      id TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (kind, id)
    );
  `);
  try { fs.chmodSync(file, 0o600); } catch {}

  const selectStmt = db.prepare('SELECT value FROM auth WHERE kind = ? AND id = ?');
  const upsertStmt = db.prepare(`INSERT INTO auth (kind, id, value, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (kind, id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`);
  const deleteStmt = db.prepare('DELETE FROM auth WHERE kind = ? AND id = ?');
  const listStmt = db.prepare('SELECT id, value FROM auth WHERE kind = ?');

  const read = (kind, id) => {
    const row = selectStmt.get(kind, id);
    return row ? JSON.parse(row.value, BufferJSON.reviver) : null;
  };
  const write = (kind, id, value) => {
    upsertStmt.run(kind, id, JSON.stringify(value, BufferJSON.replacer), Date.now());
  };
  const inTransaction = (work) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      work();
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
  };
  const fromStored = (type, value) => (type === 'app-state-sync-key' && value
    ? proto.Message.AppStateSyncKeyData.fromObject(value)
    : value);

  const state = {
    creds: read('creds', 'main') || initAuthCreds(),
    keys: {
      get: async (type, ids) => {
        const result = {};
        for (const id of ids) {
          const value = fromStored(type, read(`key:${type}`, id));
          if (value !== null && value !== undefined) result[id] = value;
        }
        return result;
      },
      set: async (data) => {
        inTransaction(() => {
          for (const [type, entries] of Object.entries(data || {})) {
            for (const [id, value] of Object.entries(entries || {})) {
              if (value === null || value === undefined) deleteStmt.run(`key:${type}`, id);
              else write(`key:${type}`, id, value);
            }
          }
        });
      },
      list: async function* list(type) {
        for (const row of listStmt.all(`key:${type}`)) {
          yield [row.id, fromStored(type, JSON.parse(row.value, BufferJSON.reviver))];
        }
      },
      listIds: async function* listIds(type) {
        for (const row of listStmt.all(`key:${type}`)) yield row.id;
      },
    },
  };

  return {
    state,
    // A linked session: WhatsApp accepted this device and gave it an identity.
    isLinked: () => Boolean(state.creds?.me?.id && state.creds?.account),
    saveCreds: () => write('creds', 'main', state.creds),
    // Forget the session (after WhatsApp unlinked it). The next socket starts a new link.
    clear: () => {
      inTransaction(() => db.exec('DELETE FROM auth'));
      state.creds = initAuthCreds();
    },
    close: () => {
      try { db.close(); } catch {}
    },
  };
}
