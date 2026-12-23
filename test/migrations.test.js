import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../server/db.js';
import { addUser } from './helpers.js';

const MIGRATIONS = fileURLToPath(new URL('../server/migrations/', import.meta.url));

// A database with only the migrations before `version` applied.
function openDbBefore(version, ctx) {
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-'));
  ctx.after(() => rmSync(dir, { recursive: true }));
  for (const file of readdirSync(MIGRATIONS).filter((f) => f < version)) copyFileSync(join(MIGRATIONS, file), join(dir, file));
  const db = openDb();
  migrate(db, dir);
  return db;
}

test('migration 004 fills in missing note content and keeps existing content', (ctx) => {
  const db = openDbBefore('004', ctx);

  addUser(db, { id: 1, role: 'admin', team: 'sales' });
  db.exec("INSERT INTO leads (id, name, email, message) VALUES (1, 'A', 'a@mail.example', 'Hi')");
  const insert = db.prepare('INSERT INTO notes (lead_id, author_id, body, content) VALUES (1, 1, ?, ?)');
  insert.run('missing', null);
  insert.run('empty', '');
  insert.run('old text', 'newer text');

  assert.ok(migrate(db).includes('004_backfill_notes_content.sql'));
  const contents = db.prepare('SELECT content FROM notes ORDER BY id').all().map((n) => n.content);
  assert.deepEqual(contents, ['missing', 'empty', 'newer text']);
});

test('migration 005 keeps every existing lead and makes submission_id unique', (ctx) => {
  const db = openDbBefore('005', ctx);
  const insert = db.prepare("INSERT INTO leads (name, email, message, submission_id) VALUES ('A', 'a@mail.example', 'Hi', ?)");
  for (const id of ['dup', 'dup', 'single', null, null, '', '']) insert.run(id);

  assert.ok(migrate(db).includes('005_unique_submission_id.sql'));
  const ids = db.prepare('SELECT submission_id FROM leads ORDER BY id').all().map((l) => l.submission_id);
  assert.deepEqual(ids, ['dup', null, 'single', null, null, null, null]);
  assert.throws(() => insert.run('dup'), /UNIQUE/);
});
