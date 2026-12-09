import { afterEach, expect, it, vi } from 'vitest';
import { authClientAddress, publicOrigin } from './requestSecurity';
import { isSameOrigin, verifyCsrf } from './auth';
afterEach(() => vi.unstubAllEnvs());

it('uses the configured origin behind TLS termination and rejects spoofed hosts/origins', () => {
  vi.stubEnv('IKO_PUBLIC_URL', 'https://connect.example.test');
  expect(publicOrigin()).toBe('https://connect.example.test');
  expect(isSameOrigin(new Request('http://localhost:4321/app/account/', { headers: { Origin: 'https://connect.example.test' } }))).toBe(true);
  expect(isSameOrigin(new Request('https://untrusted.example/app/account/', { headers: { Origin: 'https://untrusted.example' } }))).toBe(false);
  expect(isSameOrigin(new Request('https://connect.example.test/reset-password/token/', { headers: { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' } }))).toBe(true);
  expect(isSameOrigin(new Request('https://connect.example.test/reset-password/token/', { headers: { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' } }))).toBe(false);
});

it('ignores forwarded addresses unless proxy trust is explicitly enabled, and validates IPs', () => {
  const request = new Request('https://localhost', { headers: { 'X-Real-IP': '192.0.2.10', 'X-Forwarded-For': '192.0.2.99' } });
  vi.stubEnv('IKO_TRUST_PROXY', ''); expect(authClientAddress(request, '127.0.0.1')).toBe('127.0.0.1');
  vi.stubEnv('IKO_TRUST_PROXY', 'true'); expect(authClientAddress(request, '127.0.0.1')).toBe('192.0.2.10');
  expect(authClientAddress(new Request('https://localhost',{headers:{'X-Real-IP':'spoofed'}}), '127.0.0.1')).toBe('127.0.0.1');
});

it('rejects multibyte invalid CSRF tokens without throwing or exposing server errors', () => {
  vi.stubEnv('IKO_PUBLIC_URL', '');
  const request = new Request('https://localhost', { headers: { Origin: 'https://localhost' } });
  const session = { user: { id: 'user', email: 'test@example.test', displayName: 'Test', emailVerified: true }, csrfToken: 'abcdef', expiresAt: Date.now() + 1000 };
  expect(verifyCsrf(request, session, 'éééééé')).toBe(false);
  expect(verifyCsrf(request, session, 'abcdef')).toBe(true);
});
