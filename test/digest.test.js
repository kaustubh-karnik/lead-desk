import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

// Lambda clocks are in UTC, so run with that timezone even on an IST machine.
process.env.TZ = 'UTC';

test('digest covers the full IST day, including leads just after midnight', async (ctx) => {
  // 9:00 AM IST on 11 March, so the digest covers 10 March IST.
  const t = await startTestServer({ clock: () => new Date('2026-03-11T09:00:00+05:30') });
  ctx.after(() => t.close());
  const insert = t.db.prepare("INSERT INTO leads (name, email, message, created_at) VALUES (?, 'a@mail.example', 'Hi', ?)");
  const add = (name, istTime) => insert.run(name, new Date(`${istTime}+05:30`).toISOString());
  add('day before', '2026-03-09T23:59:59.999');
  add('midnight', '2026-03-10T00:00:00.000');
  add('early morning', '2026-03-10T03:00:00.000');
  add('end of day', '2026-03-10T23:59:59.999');
  add('next day', '2026-03-11T00:00:00.000');

  const res = await t.request('/api/internal/digest', { method: 'POST' });
  assert.equal(res.body.date, '2026-03-10');
  assert.deepEqual(res.body.leads.map((l) => l.name), ['midnight', 'early morning', 'end of day']);
});
