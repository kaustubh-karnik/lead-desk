import { createHash, timingSafeEqual } from 'node:crypto';

const hash = (value) => createHash('sha256').update(value).digest();

// Compares two strings without leaking where they differ through timing.
export function safeEqual(a, b) {
  return timingSafeEqual(hash(a), hash(b));
}

// Checks an "Authorization: Bearer <secret>" header.
// With no secret configured, every request is refused.
export function hasSecret(req, secret) {
  const [, given] = /^Bearer (.+)$/i.exec(req.get('authorization') ?? '') ?? [];
  if (!secret || !given) return false;
  return safeEqual(given, secret);
}
