import { afterEach, describe, expect, it, vi } from 'vitest';
import database from './db';
import { authenticateUser, createUser } from './auth';
import { createPasswordReset, resetPassword } from './accounts';
import { createEmailVerification, hasEmailVerification, purgeUnverifiedAccounts, UNVERIFIED_ACCOUNT_LIFETIME_MS, VERIFY_LIFETIME_MS, verifyEmail } from './emailVerification';
import { emailVerificationRequired, registrationOpen } from './recoveryMail';

const password = 'Verification-password-123';
const users: string[] = [];
afterEach(() => { vi.unstubAllEnvs(); for (const id of users.splice(0)) database.prepare('DELETE FROM users WHERE id = ?').run(id); });
const register = async (verified = false) => {
  const result = await createUser({ email: `${crypto.randomUUID()}@example.test`, displayName: 'Verification test', password, verified });
  const user = 'user' in result ? result.user : undefined;
  if (!user) throw new Error('Registration failed');
  users.push(user.id); return user;
};
const verified = (id: string) => (database.prepare('SELECT email_verified_at FROM users WHERE id = ?').get(id) as { email_verified_at: number | null }).email_verified_at != null;

describe('email verification', () => {
  it('starts accounts unverified, confirms once with a hashed link and spends every link', async () => {
    const account = await register();
    expect(account.emailVerified).toBe(false);
    expect((await authenticateUser(account.email, password))?.emailVerified).toBe(false);
    const first = createEmailVerification(account.id)!, second = createEmailVerification(account.id)!;
    expect(first.email).toBe(account.email);
    expect(JSON.stringify(database.prepare('SELECT * FROM email_verifications').all())).not.toContain(first.token);
    expect(hasEmailVerification(first.token)).toBe(true);
    expect(verifyEmail(second.token)).toEqual({ userId: account.id });
    expect(verified(account.id)).toBe(true);
    expect((await authenticateUser(account.email, password))?.emailVerified).toBe(true);
    expect(hasEmailVerification(first.token)).toBe(false);
    expect(verifyEmail(first.token)).toBeNull();
    // Nothing more to send once confirmed.
    expect(createEmailVerification(account.id)).toBeNull();
  });

  it('rejects malformed and expired links and limits how many are sent', async () => {
    const account = await register(), now = Date.now();
    expect(verifyEmail('not-a-token')).toBeNull();
    const link = createEmailVerification(account.id, now)!;
    expect(verifyEmail(link.token, now + VERIFY_LIFETIME_MS + 1)).toBeNull();
    expect(verified(account.id)).toBe(false);
    createEmailVerification(account.id, now); createEmailVerification(account.id, now);
    expect(createEmailVerification(account.id, now)).toBeNull();
  });

  it('lets a password reset link prove the address, so nobody can squat on it', async () => {
    const account = await register();
    const reset = createPasswordReset(account.email)!;
    expect(await resetPassword(reset.token, 'Owner-password-456')).toHaveProperty('user.id', account.id);
    expect(verified(account.id)).toBe(true);
  });

  it('removes unverified accounts after a week, never verified ones', async () => {
    const stale = await register(), fresh = await register(), confirmed = await register(true);
    const old = Date.now() - UNVERIFIED_ACCOUNT_LIFETIME_MS - 1;
    database.prepare('UPDATE users SET created_at = ? WHERE id IN (?, ?)').run(old, stale.id, confirmed.id);
    purgeUnverifiedAccounts();
    const remaining = (id: string) => !!database.prepare('SELECT 1 FROM users WHERE id = ?').get(id);
    expect([remaining(stale.id), remaining(fresh.id), remaining(confirmed.id)]).toEqual([false, true, true]);
  });

  it('requires verification whenever email is configured', () => {
    for (const name of ['SMTP_HOST', 'SMTP_FROM', 'IKO_PUBLIC_URL']) vi.stubEnv(name, '');
    expect(emailVerificationRequired()).toBe(false);
    // Tests run outside a production build, where registration stays open for development.
    expect(registrationOpen()).toBe(true);
    vi.stubEnv('SMTP_HOST', 'smtp.example.test'); vi.stubEnv('SMTP_FROM', 'Iko <noreply@example.test>'); vi.stubEnv('IKO_PUBLIC_URL', 'https://iko.example.test');
    expect(emailVerificationRequired()).toBe(true);
    expect(registrationOpen()).toBe(true);
  });
});
