import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

test('the leads list shows each role only the leads they may see', async (ctx) => {
  const t = await startTestServer();
  ctx.after(() => t.close());
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
  addUser(t.db, { id: 2, role: 'manager', team: 'sales' });
  addUser(t.db, { id: 3, role: 'manager', team: 'accounts' });
  addUser(t.db, { id: 4, role: 'member', team: 'sales' });
  addUser(t.db, { id: 5, role: 'member', team: 'accounts' });

  const insert = t.db.prepare("INSERT INTO leads (name, email, message, team, owner_id) VALUES (?, 'a@mail.example', 'Hi', ?, ?)");
  insert.run('sales-manager', 'sales', 2);
  insert.run('sales-member', 'sales', 4);
  insert.run('sales-unassigned', 'sales', null);
  insert.run('accounts-member', 'accounts', 5);
  insert.run('accounts-unassigned', 'accounts', null);

  const visibleTo = async (userId) => (await t.request('/api/leads', { userId })).body.map((l) => l.name).sort();

  assert.deepEqual(await visibleTo(1), [
    'accounts-member',
    'accounts-unassigned',
    'sales-manager',
    'sales-member',
    'sales-unassigned',
  ]);
  assert.deepEqual(await visibleTo(2), ['sales-manager', 'sales-member', 'sales-unassigned']);
  assert.deepEqual(await visibleTo(3), ['accounts-member', 'accounts-unassigned']);
  assert.deepEqual(await visibleTo(4), ['sales-member', 'sales-unassigned']);
  assert.deepEqual(await visibleTo(5), ['accounts-member', 'accounts-unassigned']);
});

test('opening a lead and adding a note follow the same access rules', async (ctx) => {
  const t = await startTestServer();
  ctx.after(() => t.close());
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
  addUser(t.db, { id: 2, role: 'manager', team: 'sales' });
  addUser(t.db, { id: 3, role: 'manager', team: 'accounts' });
  addUser(t.db, { id: 4, role: 'member', team: 'sales' });
  addUser(t.db, { id: 5, role: 'member', team: 'accounts' });

  const insert = t.db.prepare(
    "INSERT INTO leads (id, name, email, message, team, owner_id) VALUES (?, 'A', 'a@mail.example', 'Hi', ?, ?)",
  );
  insert.run(10, 'sales', 2);
  insert.run(11, 'sales', 4);
  insert.run(12, 'sales', null);
  insert.run(13, 'accounts', 5);

  const allowed = { 1: [10, 11, 12, 13], 2: [10, 11, 12], 3: [13], 4: [11, 12], 5: [13] };
  for (const [userId, leadIds] of Object.entries(allowed)) {
    for (const id of [10, 11, 12, 13]) {
      const canSee = leadIds.includes(id);
      const label = `user ${userId}, lead ${id}`;
      const notesBefore = t.db.prepare('SELECT COUNT(*) AS n FROM notes').get().n;

      const opened = await t.request(`/api/leads/${id}`, { userId });
      assert.equal(opened.status, canSee ? 200 : 404, label);

      const noted = await t.request(`/api/leads/${id}/notes`, { method: 'POST', userId, body: { text: 'Called' } });
      assert.equal(noted.status, canSee ? 201 : 404, label);
      assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM notes').get().n, notesBefore + (canSee ? 1 : 0), label);
    }
  }

  assert.equal((await t.request('/api/leads/999', { userId: 1 })).status, 404);
});
