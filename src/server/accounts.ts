import { createHash, randomBytes } from 'node:crypto';
import database from './db';
import { allowAuthAttempt, hashPassword, normalizeEmail, passwordError, verifyPassword } from './auth';

type Account = { id: string; email: string; password_hash: string };
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const tokenValid = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token);
const account = (id: string) => database.prepare('SELECT id, email, password_hash FROM users WHERE id = ?').get(id) as Account | undefined;
export const RESET_LIFETIME_MS = 30 * 60 * 1000;

/** Keep only hashes at rest. Requesting a new link does not invalidate an earlier email. */
export function createPasswordReset(emailInput: string) {
  const email = normalizeEmail(emailInput), now = Date.now();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  if (allowAuthAttempt(`recovery-email:${email}`, now, 3, 60 * 60 * 1000)) return null;
  database.prepare('DELETE FROM password_resets WHERE expires_at <= ?').run(now);
  const user = database.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string } | undefined;
  if (!user) return null;
  const token = randomBytes(32).toString('base64url');
  database.prepare('INSERT INTO password_resets VALUES (?, ?, ?, ?)').run(digest(token), user.id, now + RESET_LIFETIME_MS, now);
  return { token, email };
}

export function hasPasswordReset(token: string) {
  return tokenValid(token) && !!database.prepare('SELECT 1 FROM password_resets WHERE token_hash = ? AND expires_at > ?').get(digest(token), Date.now());
}

/** Password changes and session/reset revocation commit together; scrypt runs outside the lock. */
function replacePassword(user: Account, passwordHash: string, token?: string) {
  database.exec('BEGIN IMMEDIATE');
  try {
    if (token && !database.prepare('DELETE FROM password_resets WHERE token_hash = ? AND user_id = ? AND expires_at > ? RETURNING user_id')
      .get(digest(token), user.id, Date.now())) { database.exec('ROLLBACK'); return false; }
    // A reset link arrived by email, so it also proves the address.
    const changed = database.prepare(`UPDATE users SET password_hash = ?, updated_at = ?${token ? ', email_verified_at = COALESCE(email_verified_at, ?)' : ''} WHERE id = ? AND password_hash = ?`)
      .run(...(token ? [passwordHash, Date.now(), Date.now(), user.id, user.password_hash] : [passwordHash, Date.now(), user.id, user.password_hash])).changes;
    if (!changed) { database.exec('ROLLBACK'); return false; }
    database.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    database.prepare('DELETE FROM password_resets WHERE user_id = ?').run(user.id);
    database.exec('COMMIT'); return true;
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}

export async function resetPassword(token: string, password: string) {
  const error = passwordError(password);
  if (error) return { error };
  if (!tokenValid(token)) return { error: 'This reset link is invalid or expired.' };
  const user = database.prepare(`SELECT users.id, users.email, users.password_hash FROM password_resets
    JOIN users ON users.id = password_resets.user_id WHERE token_hash = ? AND expires_at > ?`).get(digest(token), Date.now()) as Account | undefined;
  if (!user || !replacePassword(user, await hashPassword(password), token)) return { error: 'This reset link is invalid or expired.' };
  return { user: { id: user.id, email: user.email } };
}

export async function changePassword(userId: string, currentPassword: string, password: string) {
  const error = passwordError(password);
  if (error) return { error };
  const user = account(userId);
  if (!user || !await verifyPassword(currentPassword, user.password_hash)) return { error: 'Current password is incorrect.' };
  if (!replacePassword(user, await hashPassword(password))) return { error: 'Account changed. Sign in again and retry.' };
  return { user: { id: user.id, email: user.email } };
}

export async function revokeAccountSessions(userId: string, password: string) {
  const user = account(userId);
  if (!user || !await verifyPassword(password, user.password_hash)) return false;
  database.prepare('DELETE FROM sessions WHERE user_id = ? AND EXISTS (SELECT 1 FROM users WHERE id = ? AND password_hash = ?)')
    .run(userId, userId, user.password_hash);
  return true;
}

/** Foreign keys atomically remove projects, links, libraries, reset tokens and every session. */
export async function deleteAccount(userId: string, password: string) {
  const user = account(userId);
  if (!user || !await verifyPassword(password, user.password_hash)) return false;
  return database.prepare('DELETE FROM users WHERE id = ? AND password_hash = ?').run(userId, user.password_hash).changes > 0;
}
