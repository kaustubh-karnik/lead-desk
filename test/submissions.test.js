import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

const enquiry = { name: 'A', email: 'a@mail.example', message: 'Hi' };
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('repeated taps with one submission_id create one lead and one email', async (ctx) => {
  const t = await startTestServer();
  ctx.after(() => t.close());
  const send = () => t.request('/api/leads', { method: 'POST', body: { ...enquiry, submission_id: 'tap-1' } });

  const together = await Promise.all([send(), send(), send()]);
  const later = await send();

  assert.deepEqual(together.map((r) => r.status).sort(), [200, 200, 201]);
  assert.equal(later.status, 200);
  assert.equal(new Set([...together, later].map((r) => r.body.id)).size, 1);
  assert.equal(count(t.db, 'leads'), 1);
  assert.equal(count(t.db, 'outbox'), 1);
});

test('different or missing submission_ids create separate leads', async (ctx) => {
  const t = await startTestServer();
  ctx.after(() => t.close());
  for (const submission_id of ['one', 'two', undefined, undefined, '', '']) {
    const res = await t.request('/api/leads', { method: 'POST', body: { ...enquiry, submission_id } });
    assert.equal(res.status, 201);
  }
  assert.equal(count(t.db, 'leads'), 6);
  assert.equal(count(t.db, 'outbox'), 6);
});

test('a failed thank-you email still saves the lead', async (ctx) => {
  ctx.mock.method(console, 'error', () => {});
  const mailer = { send: async () => { throw new Error('provider down'); } };
  const t = await startTestServer({ mailer });
  ctx.after(() => t.close());
  const res = await t.request('/api/leads', { method: 'POST', body: { ...enquiry, submission_id: 'one' } });
  assert.equal(res.status, 201);
  assert.equal(count(t.db, 'leads'), 1);
});
