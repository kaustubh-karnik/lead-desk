import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

// Lambda clocks are in UTC, so run with that timezone even on an IST machine.
process.env.TZ = 'UTC';

test('digest covers the full IST day, including leads just after midnight', async (ctx) => {
  // 9:00 AM IST on 11 March, so the digest covers 10 March IST.
  const t = await startTestServer({
    clock: () => new Date('2026-03-11T09:00:00+05:30'),
    digestSecret: 'test-secret',
  });
  ctx.after(() => t.close());
  const insert = t.db.prepare("INSERT INTO leads (name, email, message, created_at) VALUES (?, 'a@mail.example', 'Hi', ?)");
  const add = (name, istTime) => insert.run(name, new Date(`${istTime}+05:30`).toISOString());
  add('day before', '2026-03-09T23:59:59.999');
  add('midnight', '2026-03-10T00:00:00.000');
  add('early morning', '2026-03-10T03:00:00.000');
  add('end of day', '2026-03-10T23:59:59.999');
  add('next day', '2026-03-11T00:00:00.000');

  const res = await t.request('/api/internal/digest', {
    method: 'POST',
    headers: { authorization: 'Bearer test-secret' },
  });
  assert.equal(res.body.date, '2026-03-10');
  assert.deepEqual(res.body.leads.map((l) => l.name), ['midnight', 'early morning', 'end of day']);
});

const outboxCount = (t) => t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n;

test('the scheduler endpoint refuses callers without the right secret', async (ctx) => {
  const t = await startTestServer({ digestSecret: 'test-secret' });
  ctx.after(() => t.close());
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });

  for (const authorization of [undefined, '', 'test-secret', 'Bearer wrong', 'Bearer ']) {
    const headers = authorization === undefined ? {} : { authorization };
    const res = await t.request('/api/internal/digest', { method: 'POST', userId: 1, headers });
    assert.equal(res.status, 401, `authorization: ${authorization}`);
    assert.deepEqual(res.body, { error: 'Not authorised' });
  }
  assert.equal(outboxCount(t), 0);
});

test('the scheduler endpoint refuses everyone when no secret is configured', async (ctx) => {
  ctx.mock.method(console, 'error', () => {});
  const t = await startTestServer({ digestSecret: '' });
  ctx.after(() => t.close());
  for (const authorization of ['Bearer undefined', 'Bearer ', 'Bearer x']) {
    const res = await t.request('/api/internal/digest', { method: 'POST', headers: { authorization } });
    assert.equal(res.status, 401);
  }
  assert.equal(outboxCount(t), 0);
});

test('only admins can send the summary from the dashboard', async (ctx) => {
  const t = await startTestServer();
  ctx.after(() => t.close());
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
  addUser(t.db, { id: 2, role: 'manager', team: 'sales' });
  addUser(t.db, { id: 3, role: 'member', team: 'sales' });
  const send = (userId) => t.request('/api/digest', { method: 'POST', userId });

  assert.equal((await send(undefined)).status, 401);
  assert.equal((await send(2)).status, 403);
  assert.equal((await send(3)).status, 403);
  assert.equal(outboxCount(t), 0);

  const res = await send(1);
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body), ['date', 'count']);
  assert.equal(outboxCount(t), 1);
});
