import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import database from './db';
import { authenticateUser, hashPassword } from './auth';
import { changePassword, createPasswordReset, deleteAccount, hasPasswordReset, resetPassword, revokeAccountSessions } from './accounts';
import { createProject, emptyCanvas } from './projects';
import { enableProjectShare, getSharedProject } from './projectShares';
import { recoveryMailConfig } from './recoveryMail';

const password = 'Original-password-123', replacement = 'Replacement-password-456';
let hash: string;
const users: string[] = [];
beforeAll(async () => { hash = await hashPassword(password); });
afterEach(() => { vi.unstubAllEnvs(); for (const id of users.splice(0)) database.prepare('DELETE FROM users WHERE id = ?').run(id); });
const user = () => {
  const id = crypto.randomUUID(), email = `${id}@example.test`; users.push(id);
  database.prepare('INSERT INTO users (id, email, display_name, password_hash, created_at, updated_at, email_verified_at) VALUES (?, ?, ?, ?, 1, 1, 1)').run(id, email, 'Account test', hash);
  for (const key of ['first', 'second']) database.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, 1)').run(`${id}-${key}`, id, key, Date.now() + 60_000);
  return { id, email };
};
const resetFor = (email: string) => {
  const reset = createPasswordReset(email); if (!reset) throw new Error('Missing fixture reset'); return reset;
};

describe('account recovery and lifecycle', () => {
  it('stores reset hashes only, allows outstanding emails, consumes once and revokes every session/link', async () => {
    const owner = user(), first = resetFor(owner.email), second = resetFor(owner.email);
    expect(hasPasswordReset(first.token)).toBe(true);
    expect(JSON.stringify(database.prepare('SELECT * FROM password_resets').all())).not.toContain(first.token);
    expect((await resetPassword(first.token, replacement))).toHaveProperty('user.id', owner.id);
    expect(hasPasswordReset(second.token)).toBe(false);
    expect(await resetPassword(first.token, password)).toHaveProperty('error');
    expect(database.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(owner.id)?.n).toBe(0);
    expect(await authenticateUser(owner.email, password)).toBeNull();
    expect(await authenticateUser(owner.email, replacement)).toHaveProperty('id', owner.id);
  });

  it('rejects expired, malformed and weak-password resets without touching the account', async () => {
    const owner = user(), reset = resetFor(owner.email);
    expect(await resetPassword(reset.token, 'short')).toHaveProperty('error');
    database.prepare('UPDATE password_resets SET expires_at = 1 WHERE user_id = ?').run(owner.id);
    expect(hasPasswordReset(reset.token)).toBe(false);
    expect(await resetPassword(reset.token, replacement)).toHaveProperty('error');
    expect(await resetPassword('invalid', replacement)).toHaveProperty('error');
    expect(await authenticateUser(owner.email, password)).toHaveProperty('id', owner.id);
    expect(database.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(owner.id)?.n).toBe(2);
  });

  it('lets only one concurrent reset succeed and invalidates every outstanding reset', async () => {
    const owner = user(), reset = resetFor(owner.email);
    const results = await Promise.all([resetPassword(reset.token, replacement), resetPassword(reset.token, 'Another-password-789')]);
    expect(results.filter(result => 'user' in result)).toHaveLength(1);
    expect(hasPasswordReset(reset.token)).toBe(false);
  });

  it('limits email floods without changing credentials or existing valid reset links', async () => {
    const owner = user();
    const first = resetFor(owner.email);
    resetFor(owner.email); resetFor(owner.email);
    expect(createPasswordReset(` ${owner.email.toUpperCase()} `)).toBeNull();
    expect(hasPasswordReset(first.token)).toBe(true);
    expect(await authenticateUser(owner.email, password)).toHaveProperty('id', owner.id);
    expect(createPasswordReset('missing@example.test')).toBeNull();
  });

  it('requires the current password for changes and sign-out-all and revokes old reset links', async () => {
    const owner = user(), reset = resetFor(owner.email);
    expect(await revokeAccountSessions(owner.id, 'wrong')).toBe(false);
    expect(await changePassword(owner.id, 'wrong', replacement)).toHaveProperty('error');
    expect(await changePassword(owner.id, password, replacement)).toHaveProperty('user.id', owner.id);
    expect(hasPasswordReset(reset.token)).toBe(false);
    expect(database.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(owner.id)?.n).toBe(0);
    const other = user();
    expect(await revokeAccountSessions(other.id, password)).toBe(true);
    expect(database.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(other.id)?.n).toBe(0);
  });

  it('deletes all dependent account data atomically while preserving another account', async () => {
    const owner = user(), other = user();
    const project = createProject(owner.id, 'Delete fixture', emptyCanvas());
    if ('error' in project) throw new Error(project.error);
    const share = enableProjectShare(owner.id, project.id, false)!;
    database.prepare('INSERT INTO user_libraries VALUES (?, ?, 1, 1)').run(owner.id, '{}');
    resetFor(owner.email);
    expect(await deleteAccount(owner.id, 'wrong')).toBe(false);
    expect(getSharedProject(share.path.split('/')[2])).not.toBeNull();
    expect(await deleteAccount(owner.id, password)).toBe(true);
    for (const table of ['sessions', 'projects', 'user_libraries', 'password_resets']) expect(database.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).get(owner.id)?.n).toBe(0);
    expect(getSharedProject(share.path.split('/')[2])).toBeNull();
    expect(database.prepare('SELECT id FROM users WHERE id = ?').get(other.id)?.id).toBe(other.id);
    expect(await authenticateUser(owner.email, password)).toBeNull();
  });
});

it('requires a canonical HTTPS origin and TLS for remote SMTP, never a request Host', () => {
  vi.stubEnv('SMTP_HOST', 'smtp.example.test'); vi.stubEnv('SMTP_FROM', 'Iko <reset@example.test>'); vi.stubEnv('IKO_PUBLIC_URL', 'https://connect.example.test');
  expect(recoveryMailConfig()).toMatchObject({ origin: 'https://connect.example.test', options: { requireTLS: true } });
  vi.stubEnv('IKO_PUBLIC_URL', 'http://connect.example.test'); expect(recoveryMailConfig()).toBeNull();
  vi.stubEnv('IKO_PUBLIC_URL', 'https://attacker@connect.example.test'); expect(recoveryMailConfig()).toBeNull();
  vi.stubEnv('IKO_PUBLIC_URL', 'https://connect.example.test/path'); expect(recoveryMailConfig()).toBeNull();
});
