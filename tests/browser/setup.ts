import { request } from '@playwright/test';
import { mkdirSync } from 'node:fs';
export default async function setup() {
  mkdirSync('.test-auth', { recursive: true, mode: 0o700 });
  for (const name of ['state', 'other']) {
    const api = await request.newContext({ baseURL: 'https://localhost:4361', ignoreHTTPSErrors: true });
    const password = `Test-only-${crypto.randomUUID()}`;
    const result = await api.post('/register/', { headers: { Origin: 'https://localhost:4361' }, form: { email: `${crypto.randomUUID()}@example.test`, displayName: 'Browser test', password, confirmation: password } });
    if (!result.url().endsWith('/app/')) throw new Error('Test account registration failed');
    await api.storageState({ path: `.test-auth/${name}.json` }); await api.dispose();
  }
}
