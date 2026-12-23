import { createInterface } from 'node:readline/promises';
import { openDb, migrate } from './db.js';
import { hashPassword } from './lib/password.js';

const MIN_LENGTH = 12;

const email = process.argv[2];
if (!email) {
  console.error('Usage: npm run set-password -- <email>');
  process.exit(1);
}

const db = openDb(process.env.DB_PATH || 'data/lead-desk.db');
migrate(db);
const user = db.prepare('SELECT id, name FROM users WHERE email = ? COLLATE NOCASE').get(email);
if (!user) {
  console.error(`No user with the email ${email}`);
  process.exit(1);
}

const prompt = createInterface({ input: process.stdin, output: process.stdout });
const password = await prompt.question(`New password for ${user.name} (shown as you type): `);
prompt.close();
if (password.length < MIN_LENGTH) {
  console.error(`The password must be at least ${MIN_LENGTH} characters`);
  process.exit(1);
}

db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(password), user.id);
console.log(`Password set for ${user.name}.`);
