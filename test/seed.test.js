import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.js';

const SEED = fileURLToPath(new URL('../server/seed.js', import.meta.url));

test('seeded notes have text in the content column', (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-'));
  ctx.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, 'seed.db');
  execFileSync(process.execPath, [SEED], { env: { ...process.env, DB_PATH: path }, stdio: 'pipe' });

  const db = openDb(path);
  const notes = db.prepare("SELECT COUNT(*) AS total, SUM(content IS NULL OR content = '') AS blank FROM notes").get();
  db.close();
  assert.ok(notes.total > 0);
  assert.equal(notes.blank, 0);
});
