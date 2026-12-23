import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

test('leads list has owner names and note counts, newest first, from one query', async (ctx) => {
  const t = await startTestServer();
  ctx.after(() => t.close());
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
  addUser(t.db, { id: 2, role: 'member', team: 'sales' });

  const addLead = t.db.prepare(
    "INSERT INTO leads (id, name, email, message, owner_id, created_at) VALUES (?, 'A', 'a@mail.example', 'Hi', ?, ?)",
  );
  addLead.run(1, 2, '2026-03-10T10:00:00.000Z');
  addLead.run(2, null, '2026-03-12T10:00:00.000Z');
  addLead.run(3, null, '2026-03-11T10:00:00.000Z');
  const addNote = t.db.prepare("INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, 1, 'x', 'x')");
  for (const leadId of [1, 1, 3]) addNote.run(leadId);

  const prepare = ctx.mock.method(t.db, 'prepare');
  const { body } = await t.request('/api/leads', { userId: 1 });

  assert.deepEqual(
    body.map((l) => [l.id, l.owner_name, l.notes_count]),
    [
      [2, null, 0],
      [3, null, 1],
      [1, 'User 2', 2],
    ],
  );
  // One query to look up the signed-in user, one for the list.
  assert.equal(prepare.mock.callCount(), 2);
});
