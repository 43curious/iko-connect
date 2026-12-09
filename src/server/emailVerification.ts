import { createHash, randomBytes } from 'node:crypto';
import database from './db';
import { allowAuthAttempt } from './auth';

export const VERIFY_LIFETIME_MS = 24 * 60 * 60 * 1000;
/** Unverified accounts are removed after this, so nobody can hold an address they cannot read. */
export const UNVERIFIED_ACCOUNT_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const tokenValid = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token);

/** A new link for an unverified account; at most three an hour. Keeps only the hash. */
export function createEmailVerification(userId: string, now = Date.now()) {
  const user = database.prepare('SELECT email FROM users WHERE id = ? AND email_verified_at IS NULL').get(userId) as { email: string } | undefined;
  if (!user || allowAuthAttempt(`verify-email:${userId}`, now, 3, 60 * 60 * 1000)) return null;
  database.prepare('DELETE FROM email_verifications WHERE expires_at <= ?').run(now);
  const token = randomBytes(32).toString('base64url');
  database.prepare('INSERT INTO email_verifications VALUES (?, ?, ?, ?)').run(digest(token), userId, now + VERIFY_LIFETIME_MS, now);
  return { token, email: user.email };
}

export const hasEmailVerification = (token: string, now = Date.now()) =>
  tokenValid(token) && !!database.prepare('SELECT 1 FROM email_verifications WHERE token_hash = ? AND expires_at > ?').get(digest(token), now);

/** Confirms the address behind a link and spends every link for that account. */
export function verifyEmail(token: string, now = Date.now()): { userId: string } | null {
  if (!tokenValid(token)) return null;
  database.exec('BEGIN IMMEDIATE');
  try {
    const row = database.prepare('SELECT user_id FROM email_verifications WHERE token_hash = ? AND expires_at > ?').get(digest(token), now) as { user_id: string } | undefined;
    if (!row) { database.exec('ROLLBACK'); return null; }
    database.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?').run(now, now, row.user_id);
    database.prepare('DELETE FROM email_verifications WHERE user_id = ?').run(row.user_id);
    database.exec('COMMIT');
    return { userId: row.user_id };
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}

export const purgeUnverifiedAccounts = (now = Date.now()) =>
  database.prepare('DELETE FROM users WHERE email_verified_at IS NULL AND created_at <= ?').run(now - UNVERIFIED_ACCOUNT_LIFETIME_MS).changes;
