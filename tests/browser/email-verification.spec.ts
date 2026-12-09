import { DatabaseSync } from 'node:sqlite';
import { test, expect, diagram } from './fixtures';
import { ORIGIN, mailedLink, testServer } from './mail';

test('new accounts confirm their email before they can use the app', async ({ browser }) => {
  // Independent throttling window in the disposable database.
  const database = new DatabaseSync((await testServer()).databasePath);
  database.exec('DELETE FROM auth_attempts'); database.close();
  const context = await browser.newContext({ baseURL: ORIGIN, ignoreHTTPSErrors: true, storageState: { cookies: [], origins: [] } });
  const scanner = await browser.newContext({ baseURL: ORIGIN, ignoreHTTPSErrors: true, storageState: { cookies: [], origins: [] } });
  const email = `${crypto.randomUUID()}@example.test`, password = 'Verify-test-password-123';
  try {
    const page = await context.newPage();
    await page.goto('/register/');
    await page.getByLabel('Name').fill('Verification test'); await page.getByLabel('Email address').fill(email);
    await page.locator('input[name=password]').fill(password); await page.locator('input[name=confirmation]').fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/verify-email\/$/);
    await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
    await expect(page.getByText(email)).toBeVisible();

    // Signed in but unverified: the app, sign-in pages and the API stay closed.
    for (const path of ['/app/', '/app/library/', '/login/', '/register/']) {
      await page.goto(path); await expect(page).toHaveURL(/\/verify-email\/$/);
    }
    const blocked = await context.request.post('/api/projects', { headers: { Origin: ORIGIN }, data: { title: 'Blocked', document: diagram() } });
    expect(blocked.status()).toBe(401);

    const first = await mailedLink(email, 'Confirm your', 'verify-email');
    await page.getByRole('button', { name: 'Send a new link' }).click();
    await expect(page.getByRole('status')).toContainText('new link');
    const second = await mailedLink(email, 'Confirm your', 'verify-email', new Set([first]));

    // Opening a link (as a mail scanner would) does not confirm anything.
    const preview = await scanner.newPage();
    const opened = (await preview.goto(first))!;
    expect(opened.headers()['referrer-policy']).toBe('no-referrer');
    await expect(preview.getByRole('button', { name: 'Confirm email address' })).toBeVisible();
    await page.goto('/app/'); await expect(page).toHaveURL(/\/verify-email\/$/);

    // Confirming from the signed-in browser goes straight to the app; every link is then spent.
    await page.goto(second);
    await page.getByRole('button', { name: 'Confirm email address' }).click();
    await expect(page).toHaveURL(/\/app\/$/);
    await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
    await preview.reload();
    await expect(preview.getByRole('alert')).toContainText('invalid or expired');

    // Signing in again later goes to the app, not back to confirmation.
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByLabel('Email address').fill(email); await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/$/);
  } finally {
    await context.close(); await scanner.close();
  }
});
