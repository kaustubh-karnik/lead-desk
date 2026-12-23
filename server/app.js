import express from 'express';
import { createMailer } from './lib/mailer.js';
import { leadScope } from './lib/access.js';
import { runDigest } from './lib/digest.js';
import { istDayStart } from './lib/ist.js';
import { verifyPassword } from './lib/password.js';
import { hasSecret } from './lib/secret.js';
import {
  SESSION_COOKIE,
  cookieLifetime,
  cookieOptions,
  createToken,
  readSessionCookie,
  resolveSessionSecret,
  verifyToken,
} from './lib/session.js';

const TEAMS = ['sales', 'accounts'];

export function createApp({
  db,
  mailer = createMailer(db),
  clock = () => new Date(),
  digestSecret = process.env.DIGEST_SECRET,
  sessionSecret = process.env.SESSION_SECRET,
} = {}) {
  const tokenSecret = resolveSessionSecret(sessionSecret);
  const app = express();
  app.use(express.json());

  // The signed token proves who is asking. Role and team are then read fresh from the
  // database, so removing or demoting someone takes effect at once, not when the token expires.
  function currentUser(req) {
    const claims = verifyToken(readSessionCookie(req), tokenSecret, clock());
    if (!claims) return null;
    return db.prepare('SELECT id, name, role, team FROM users WHERE id = ?').get(claims.id) ?? null;
  }

  function requireUser(req, res, next) {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: 'Not signed in' });
    req.user = user;
    next();
  }

  // Returns null when the lead does not exist or the user may not see it.
  function findLead(user, id) {
    const scope = leadScope(user);
    return db.prepare(`SELECT * FROM leads WHERE id = ? AND (${scope.where})`).get(Number(id), ...scope.params) ?? null;
  }

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  app.post('/api/login', async (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    const user = db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(email.trim());
    if (!(await verifyPassword(password, user?.password_hash))) {
      return res.status(401).json({ error: 'Wrong email or password' });
    }
    const { id, name, role, team } = user;
    res.cookie(SESSION_COOKIE, createToken(user, tokenSecret, clock()), { ...cookieOptions(req), ...cookieLifetime });
    res.json({ id, name, role, team });
  });

  app.post('/api/logout', (req, res) => {
    res.clearCookie(SESSION_COOKIE, cookieOptions(req));
    res.json({ ok: true });
  });

  app.get('/api/me', requireUser, (req, res) => res.json(req.user));

  app.get('/api/users', requireUser, (req, res) => {
    res.json(db.prepare('SELECT id, name, role, team FROM users ORDER BY id').all());
  });

  // Public enquiry form.
  app.post('/api/leads', async (req, res) => {
    const { name, email, phone, message, team, submission_id } = req.body ?? {};
    if (!name?.trim() || !email?.includes('@') || !message?.trim()) {
      return res.status(400).json({ error: 'Name, a valid email and a message are required' });
    }
    const leadTeam = TEAMS.includes(team) ? team : 'sales';

    const submissionId = (typeof submission_id === 'string' && submission_id.trim()) || null;

    // The unique index on submission_id lets only one of several repeated taps through,
    // even when they reach different copies of the API at the same time.
    const result = db
      .prepare(
        `INSERT INTO leads (name, email, phone, message, team, submission_id) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (submission_id) DO NOTHING`,
      )
      .run(name.trim(), email.trim(), phone ?? null, message.trim(), leadTeam, submissionId);

    if (Number(result.changes) === 0) {
      const existing = db.prepare('SELECT id FROM leads WHERE submission_id = ?').get(submissionId);
      return res.status(200).json({ id: existing.id });
    }

    // The lead is already saved, so a failed email must not make the form report an error.
    try {
      await mailer.send({
        to: email,
        subject: 'Thanks for your enquiry',
        body: `Hi ${name.trim()}, thanks for getting in touch. Our ${leadTeam} team will reply shortly.`,
      });
    } catch (err) {
      console.error(`Thank-you email failed for lead ${result.lastInsertRowid}:`, err);
    }

    res.status(201).json({ id: Number(result.lastInsertRowid) });
  });

  app.get('/api/stats', requireUser, (req, res) => {
    // Counted from the database because each copy of the API has its own memory.
    const { count } = db
      .prepare('SELECT COUNT(*) AS count FROM leads WHERE created_at >= ?')
      .get(istDayStart(clock()).toISOString());
    res.json({ leadsToday: count });
  });

  app.get('/api/leads', requireUser, (req, res) => {
    const scope = leadScope(req.user);
    // One query for everything: each query is a network round trip in production.
    const leads = db
      .prepare(
        `SELECT leads.*, users.name AS owner_name, COUNT(notes.id) AS notes_count
         FROM leads
         LEFT JOIN users ON users.id = leads.owner_id
         LEFT JOIN notes ON notes.lead_id = leads.id
         WHERE ${scope.where}
         GROUP BY leads.id
         ORDER BY leads.created_at DESC`,
      )
      .all(...scope.params);

    res.json(leads);
  });

  app.get('/api/leads/:id', requireUser, (req, res) => {
    const lead = findLead(req.user, req.params.id);
    if (!lead) return res.status(404).json({ error: 'Lead not found' });

    const notes = db
      .prepare(
        `SELECT notes.id, notes.content AS text, notes.created_at, users.name AS author
         FROM notes JOIN users ON users.id = notes.author_id
         WHERE notes.lead_id = ? ORDER BY notes.created_at`,
      )
      .all(lead.id);

    res.json({ ...lead, notes });
  });

  app.post('/api/leads/:id/notes', requireUser, (req, res) => {
    const text = req.body?.text?.trim();
    if (!text) return res.status(400).json({ error: 'Note text is required' });
    const lead = findLead(req.user, req.params.id);
    if (!lead) return res.status(404).json({ error: 'Lead not found' });

    const result = db
      .prepare('INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, ?, ?, ?)')
      .run(lead.id, req.user.id, text, text);
    res.status(201).json({ id: Number(result.lastInsertRowid) });
  });

  // Called by the scheduler every morning at 9:00 AM IST, with the shared secret.
  app.post('/api/internal/digest', async (req, res) => {
    if (!digestSecret) console.error('Digest refused: DIGEST_SECRET is not set');
    if (!hasSecret(req, digestSecret)) return res.status(401).json({ error: 'Not authorised' });
    res.json(await runDigest(db, mailer, clock()));
  });

  // The dashboard button. Admins only, because the summary covers both teams.
  app.post('/api/digest', requireUser, async (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Only admins can send the summary' });
    const { date, count } = await runDigest(db, mailer, clock());
    res.json({ date, count });
  });

  return app;
}
