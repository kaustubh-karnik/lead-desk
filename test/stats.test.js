import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

// Lambda clocks are in UTC, so run with that timezone even on an IST machine.
process.env.TZ = 'UTC';

test('leads today counts database leads since IST midnight', async (ctx) => {
  let now = new Date('2026-03-10T03:00:00+05:30');
  const t = await startTestServer({ clock: () => now });
  ctx.after(() => t.close());
  addUser(t.db, { id: 1, role: 'member', team: 'sales' });
  // Inserted directly, as if another copy of the API had saved them.
  const insert = t.db.prepare("INSERT INTO leads (name, email, message, created_at) VALUES ('A', 'a@mail.example', 'Hi', ?)");
  const add = (istTime) => insert.run(new Date(`${istTime}+05:30`).toISOString());
  const leadsToday = async () => (await t.request('/api/stats', { userId: 1 })).body.leadsToday;

  add('2026-03-09T23:59:59.999');
  add('2026-03-10T00:00:00.000');
  add('2026-03-10T02:00:00.000');
  assert.equal(await leadsToday(), 2);

  // Still the same IST day after UTC midnight (5:30 AM IST).
  now = new Date('2026-03-10T09:00:00+05:30');
  assert.equal(await leadsToday(), 2);

  // Resets at IST midnight, even with no new leads.
  now = new Date('2026-03-11T00:00:00+05:30');
  assert.equal(await leadsToday(), 0);
});

test('submitting the enquiry form raises leads today', async (ctx) => {
  const t = await startTestServer();
  ctx.after(() => t.close());
  addUser(t.db, { id: 1, role: 'member', team: 'sales' });
  await t.request('/api/leads', { method: 'POST', body: { name: 'A', email: 'a@mail.example', message: 'Hi' } });
  assert.equal((await t.request('/api/stats', { userId: 1 })).body.leadsToday, 1);
});
