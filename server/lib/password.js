import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const COST = { N: 2 ** 15, r: 8, p: 3 };
const MAX_MEMORY = 64 * 1024 * 1024;

// The cost settings are stored with each hash, so they can be raised later.
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 32, { ...COST, maxmem: MAX_MEMORY });
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$');
}

let unusableHash;

// With no stored hash this does the same work and returns false, so response times
// do not reveal which email addresses have an account.
export async function verifyPassword(password, storedHash) {
  unusableHash ??= hashPassword(randomBytes(32).toString('hex'));
  const [, N, r, p, salt, key] = (storedHash ?? (await unusableHash)).split('$');
  const expected = Buffer.from(key, 'base64');
  const actual = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
    maxmem: MAX_MEMORY,
  });
  return timingSafeEqual(actual, expected) && Boolean(storedHash);
}
