import { createHmac, randomBytes } from 'node:crypto';
import { safeEqual } from './secret.js';

export const SESSION_COOKIE = 'lead_desk_session';
const SESSION_MS = 12 * 60 * 60 * 1000;

// Every copy of the API must share one secret, or a session made by one is refused by the others.
export function resolveSessionSecret(secret, env = process.env) {
  if (secret) {
    if (secret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
    return secret;
  }
  if (env.NODE_ENV === 'production' || env.AWS_LAMBDA_FUNCTION_NAME) throw new Error('SESSION_SECRET is not set');
  console.warn('SESSION_SECRET is not set: using a temporary one, so a restart signs everyone out.');
  return randomBytes(32).toString('hex');
}

const sign = (payload, secret) => createHmac('sha256', secret).update(payload).digest('base64url');

export function createToken(user, secret, now) {
  const claims = { id: user.id, role: user.role, team: user.team, exp: now.getTime() + SESSION_MS };
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${payload}.${sign(payload, secret)}`;
}

// Returns the claims, or null if the token is missing, altered or expired.
export function verifyToken(token, secret, now) {
  const [payload, signature, ...rest] = (token ?? '').split('.');
  if (!payload || !signature || rest.length || !safeEqual(signature, sign(payload, secret))) return null;
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  return claims.exp > now.getTime() ? claims : null;
}

export function readSessionCookie(req) {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === SESSION_COOKIE) return value;
  }
  return null;
}

// httpOnly keeps the token away from page scripts; sameSite stops other sites from using it.
// Only local development may use plain http.
export function cookieOptions(req) {
  const local = ['localhost', '127.0.0.1'].includes(req.hostname);
  return { httpOnly: true, sameSite: 'strict', secure: !local, path: '/api' };
}

export const cookieLifetime = { maxAge: SESSION_MS };
