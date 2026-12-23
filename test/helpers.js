import { openDb, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';
import { createMailer } from '../server/lib/mailer.js';
import { SESSION_COOKIE, createToken } from '../server/lib/session.js';

export const SESSION_SECRET = 'test-session-secret-0123456789abcdef';

// Starts the API on a random port with a fresh in-memory database.
export async function startTestServer({ clock, mailer, digestSecret = '' } = {}) {
  const db = openDb(':memory:');
  migrate(db);
  const app = createApp({ db, mailer: mailer ?? createMailer(db, { delayMs: 5 }), clock, digestSecret, sessionSecret: SESSION_SECRET });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  // A session cookie like the one a real sign-in sets.
  const findUser = db.prepare('SELECT id, role, team FROM users WHERE id = ?');
  const sessionFor = (userId) => {
    const token = createToken(findUser.get(Number(userId)), SESSION_SECRET, clock?.() ?? new Date());
    return `${SESSION_COOKIE}=${token}`;
  };

  async function request(path, { method = 'GET', body, userId, headers } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(userId ? { cookie: sessionFor(userId) } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
  }

  return { db, request, sessionFor, close: () => new Promise((r) => server.close(r)) };
}

export function addUser(db, { id, role, team }) {
  db.prepare('INSERT INTO users (id, name, email, role, team) VALUES (?, ?, ?, ?, ?)').run(
    id,
    `User ${id}`,
    `user${id}@test.example`,
    role,
    team,
  );
}
