import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser, SESSION_SECRET } from './helpers.js';
import { hashPassword } from '../server/lib/password.js';
import { SESSION_COOKIE, createToken, resolveSessionSecret } from '../server/lib/session.js';

const PASSWORD = 'a-test-password';

async function start(ctx, options) {
  const t = await startTestServer(options);
  ctx.after(() => t.close());
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
  addUser(t.db, { id: 2, role: 'manager', team: 'accounts' });
  t.db.prepare('UPDATE users SET password_hash = ? WHERE id = 1').run(await hashPassword(PASSWORD));
  t.login = (email, password) => t.request('/api/login', { method: 'POST', body: { email, password } });
  return t;
}

const get = (t, path, cookie) => t.request(path, { headers: cookie ? { cookie } : {} });

test('signing in sets a protected cookie that works on later requests', async (ctx) => {
  const t = await start(ctx);
  const res = await t.login('USER1@test.example', PASSWORD);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { id: 1, name: 'User 1', role: 'admin', team: 'sales' });

  const setCookie = res.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  const cookie = setCookie.split(';')[0];
  const claims = JSON.parse(Buffer.from(cookie.split('=')[1].split('.')[0], 'base64url'));
  assert.deepEqual([claims.id, claims.role, claims.team], [1, 'admin', 'sales']);

  assert.deepEqual((await get(t, '/api/me', cookie)).body, res.body);
  assert.equal((await get(t, '/api/leads', cookie)).status, 200);
});

test('wrong passwords, unknown emails and users without a password get the same refusal', async (ctx) => {
  const t = await start(ctx);
  for (const [email, password] of [
    ['user1@test.example', 'wrong'],
    ['nobody@test.example', PASSWORD],
    ['user2@test.example', PASSWORD],
  ]) {
    const res = await t.login(email, password);
    assert.equal(res.status, 401);
    assert.deepEqual(res.body, { error: 'Wrong email or password' });
    assert.equal(res.headers.get('set-cookie'), null);
  }
  assert.equal((await t.login('user1@test.example', '')).status, 400);
  assert.equal((await t.login({ a: 1 }, ['x'])).status, 400);
});

test('protected routes refuse requests without a valid session', async (ctx) => {
  const t = await start(ctx);
  const routes = [
    ['GET', '/api/me'],
    ['GET', '/api/users'],
    ['GET', '/api/stats'],
    ['GET', '/api/leads'],
    ['GET', '/api/leads/1'],
    ['POST', '/api/leads/1/notes'],
    ['POST', '/api/digest'],
  ];
  for (const [method, path] of routes) {
    for (const headers of [{}, { 'x-user-id': '1' }, { cookie: `${SESSION_COOKIE}=nonsense` }]) {
      assert.equal((await t.request(path, { method, headers })).status, 401, `${method} ${path}`);
    }
  }
});

test('altered, wrongly signed and expired tokens are refused', async (ctx) => {
  let now = new Date('2026-03-10T09:00:00Z');
  const t = await start(ctx, { clock: () => now });
  const good = t.sessionFor(2);
  assert.equal((await get(t, '/api/me', good)).status, 200);

  const [payload, signature] = good.split('=')[1].split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  const asAdmin = Buffer.from(JSON.stringify({ ...claims, id: 1, role: 'admin' })).toString('base64url');
  const forged = createToken({ id: 1, role: 'admin', team: 'sales' }, `${SESSION_SECRET}x`, now);
  for (const token of [`${asAdmin}.${signature}`, `${payload}.`, payload, forged]) {
    assert.equal((await get(t, '/api/me', `${SESSION_COOKIE}=${token}`)).status, 401);
  }

  now = new Date('2026-03-10T21:00:00Z');
  assert.equal((await get(t, '/api/me', good)).status, 401);
});

test('role changes and removed users take effect on existing sessions', async (ctx) => {
  const t = await start(ctx);
  const cookie = t.sessionFor(1);
  t.db.exec("UPDATE users SET role = 'member' WHERE id = 1");
  assert.equal((await get(t, '/api/me', cookie)).body.role, 'member');
  assert.equal((await t.request('/api/digest', { method: 'POST', headers: { cookie } })).status, 403);
  t.db.exec('DELETE FROM users WHERE id = 1');
  assert.equal((await get(t, '/api/me', cookie)).status, 401);
});

test('signing out clears the cookie', async (ctx) => {
  const t = await start(ctx);
  const res = await t.request('/api/logout', { method: 'POST', userId: 1 });
  assert.match(res.headers.get('set-cookie'), new RegExp(`^${SESSION_COOKIE}=;.*Expires=Thu, 01 Jan 1970`));
});

test('a missing or short session secret is refused in production', (ctx) => {
  ctx.mock.method(console, 'warn', () => {});
  assert.throws(() => resolveSessionSecret(undefined, { NODE_ENV: 'production' }), /not set/);
  assert.throws(() => resolveSessionSecret('', { AWS_LAMBDA_FUNCTION_NAME: 'api' }), /not set/);
  assert.throws(() => resolveSessionSecret('short', {}), /at least 32/);
  assert.ok(resolveSessionSecret(undefined, {}).length >= 32);
});
