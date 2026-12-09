import type { APIRequestContext } from '@playwright/test';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export const ORIGIN = 'https://localhost:4361';
export const testServer = async () => JSON.parse(await readFile('.test-auth/server.json', 'utf8')) as { databasePath: string; mailDirectory: string };

/** Waits for a message to `email` whose subject starts with `subject` and returns the first link under `/path/`. */
export const mailedLink = async (email: string, subject: string, path: string, skip = new Set<string>()) => {
  const { mailDirectory } = await testServer(), hash = createHash('sha256').update(email).digest('hex');
  // A plain loop: the global setup runs outside any test, where expect.poll is unavailable.
  for (const deadline = Date.now() + 20_000; Date.now() < deadline; await new Promise(resolve => setTimeout(resolve, 100))) {
    for (const file of (await readdir(mailDirectory)).filter(name => name.startsWith(hash))) {
      const raw = await readFile(`${mailDirectory}/${file}`, 'utf8');
      if (!raw.includes(`Subject: ${subject}`)) continue;
      const body = Buffer.from(raw.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\s/g, ''), 'base64').toString();
      const found = body.match(new RegExp(`${ORIGIN}/${path}/[A-Za-z0-9_-]{43}/`))?.[0];
      if (found && !skip.has(found)) return found;
    }
  }
  throw new Error(`No "${subject}" email for ${email}`);
};


/** Registers through the form and confirms the address from the mailed link, leaving `api` signed in. */
export const registerVerified = async (api: APIRequestContext, email: string, password: string, displayName = 'Browser test') => {
  const registered = await api.post('/register/', { headers: { Origin: ORIGIN }, form: { email, displayName, password, confirmation: password } });
  if (!registered.url().endsWith('/verify-email/')) throw new Error(`Registration did not ask for confirmation: ${registered.url()}`);
  const confirmed = await api.post(await mailedLink(email, 'Confirm your', 'verify-email'), { headers: { Origin: ORIGIN } });
  if (!confirmed.url().endsWith('/app/')) throw new Error(`Email confirmation failed: ${confirmed.url()}`);
};
