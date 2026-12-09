import { request } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { registerVerified } from './mail';
export default async function setup() {
  mkdirSync('.test-auth', { recursive: true, mode: 0o700 });
  for (const name of ['state', 'other']) {
    const api = await request.newContext({ baseURL: 'https://localhost:4361', ignoreHTTPSErrors: true });
    const password = `Test-only-${crypto.randomUUID()}`;
    await registerVerified(api, `${crypto.randomUUID()}@example.test`, password);
    await api.storageState({ path: `.test-auth/${name}.json` }); await api.dispose();
  }
}
