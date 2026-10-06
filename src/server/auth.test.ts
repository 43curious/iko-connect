import { describe, expect, it } from 'vitest';
import { allowAuthAttempt, hashPassword, normalizeEmail, validateRegistration } from './auth';

describe('account validation', () => {
  it('normalizes emails and requires long passwords', () => {
    expect(normalizeEmail(' User@Example.COM ')).toBe('user@example.com');
    expect(validateRegistration({ email: 'user@example.com', displayName: 'User', password: 'too-short' })).toHaveProperty('error');
    expect(validateRegistration({ email: 'user@example.com', displayName: 'User', password: 'a secure password' })).not.toHaveProperty('error');
  });

  it('limits attempts across both auth forms per address and resets after the window', () => {
    const address = crypto.randomUUID(), start = Date.now();
    for (let i = 0; i < 10; i++) expect(allowAuthAttempt(address, start)).toBe(0);
    expect(allowAuthAttempt(address, start)).toBeGreaterThan(0);
    expect(allowAuthAttempt(crypto.randomUUID(), start)).toBe(0);
    expect(allowAuthAttempt(address, start + 15 * 60 * 1000)).toBe(0);
  });

  it('stores a salted password hash rather than the password', async () => {
    const hash = await hashPassword('a secure password');
    expect(hash).toMatch(/^scrypt\$/);
    expect(hash).not.toContain('a secure password');
  });
});
