// Responsive shadcn UI integration check. Requires IKO_CHECK_EMAIL/PASSWORD and Playwright.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
const { IKO_CHECK_EMAIL: email, IKO_CHECK_PASSWORD: password, IKO_CHECK_SCREENSHOTS: screenshots } = process.env;
assert(email && password, 'Set IKO_CHECK_EMAIL and IKO_CHECK_PASSWORD');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = new URL(process.env.IKO_CHECK_URL ?? 'http://localhost:4322');
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ reducedMotion: 'reduce' });
const page = await context.newPage(), errors = [];
page.on('pageerror', error => errors.push(error.message));
let projectId, csrf;
const checkTheme = async () => {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Horizontal overflow');
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()), '#18181b');
  assert(await page.locator('[data-slot="button"]').count(), 'Missing shadcn buttons');
};
const capture = async name => { if (screenshots) await page.screenshot({ path: join(screenshots, `${name}.png`), fullPage: true }); };
if (screenshots) await mkdir(screenshots, { recursive: true });
try {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of ['/', '/login/', '/register/']) {
      await page.goto(new URL(route, base).href); await checkTheme();
      await capture(`${route === '/' ? 'home' : route.split('/')[1]}-${width}`);
    }
  }
  const login = await context.request.post(new URL('/login/', base).href, { headers: { Origin: base.origin }, form: { email, password, next: '/app/' } });
  assert(login.url().endsWith('/app/'), 'Login failed');
  csrf = (await login.text()).match(/name="csrf" value="([^"]+)"/)?.[1]; assert(csrf);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(new URL('/app/', base).href);
    await page.waitForFunction(() => ![...document.querySelectorAll('astro-island')].some(island => island.hasAttribute('ssr')));
    await checkTheme();
    assert.equal(await page.getByRole('link', { name: 'Projects', exact: true }).getAttribute('aria-current'), 'page');
    await capture(`projects-${width}`);
    const trigger = page.getByRole('button', { name: 'New project', exact: true }); await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'New project', exact: true }); await dialog.waitFor();
    assert.equal(await dialog.getAttribute('data-slot'), 'dialog-content');
    assert(await page.getByRole('textbox', { name: 'Project name' }).evaluate(element => element === document.activeElement));
    for (let index = 0; index < 8; index++) await page.keyboard.press('Tab');
    assert(await dialog.evaluate(element => element.contains(document.activeElement)), 'Focus escaped the project dialog');
    await capture(`new-project-${width}`); await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' }); assert(await trigger.evaluate(element => element === document.activeElement));
  }
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  await page.getByRole('textbox', { name: 'Project name' }).fill('Design system browser check');
  await page.getByRole('button', { name: 'Create and open', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search catalog' }).waitFor();
  projectId = new URL(page.url()).pathname.match(/^\/app\/([^/]+)\/$/)?.[1]; assert(projectId);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 }); await checkTheme();
    await page.getByRole('tab', { name: 'Library', exact: true }).click();
    await capture(`editor-library-${width}`);
    await page.getByRole('tab', { name: 'Project', exact: true }).click();
    await page.getByRole('tab', { name: 'Inspector', exact: true }).click();
    await page.getByRole('heading', { name: 'Component inspector' }).waitFor();
    await page.getByRole('tab', { name: 'Export', exact: true }).click();
    await page.getByRole('button', { name: 'Download SVG', exact: true }).waitFor(); await checkTheme();
    await capture(`editor-export-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('tab', { name: 'Library', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search catalog' }).fill('Generic Mixer');
  await page.locator('.preset-add').click();
  await page.locator('.device-layer .node-header').click();
  const inspector = page.locator('.inspector'); await inspector.waitFor();
  await inspector.getByRole('textbox', { name: 'Name', exact: true }).fill('UI check mixer');
  await inspector.getByRole('textbox', { name: 'Notes', exact: true }).fill('Installer notes');
  await inspector.getByRole('textbox', { name: 'Notes', exact: true }).blur();
  await inspector.getByRole('button', { name: 'Add input group', exact: true }).click();
  await inspector.getByRole('spinbutton', { name: 'Inputs port amount 2', exact: true }).waitFor();
  await inspector.getByRole('button', { name: 'Remove input group 2', exact: true }).click();
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const device = page.locator('.device-layer > g');
  const bounds = await device.boundingBox(); assert(bounds.y >= 56, 'Fit placed equipment behind the header');
  await page.getByRole('status', { name: 'Project saved', exact: true }).waitFor();
  await capture('editor-inspector-1440');
  await page.reload(); await page.getByRole('textbox', { name: 'Search catalog' }).waitFor();
  await page.getByRole('button', { name: 'Hide sidebar', exact: true }).click();
  await device.locator('.node-header').click();
  await inspector.getByRole('textbox', { name: 'Name', exact: true }).waitFor();
  assert.equal(await inspector.getByRole('textbox', { name: 'Name', exact: true }).inputValue(), 'UI check mixer');
  assert.equal(await inspector.getByRole('textbox', { name: 'Notes', exact: true }).inputValue(), 'Installer notes');
  assert.equal(await device.locator('[data-side="input"]').count(), 8);
  assert.equal(await device.locator('[data-side="output"]').count(), 5);
  await page.getByRole('button', { name: 'Hide sidebar', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.side-stack')?.getBoundingClientRect().width <= 44);
  await page.getByRole('status', { name: 'Project saved', exact: true }).waitFor();
  await capture('editor-canvas-1440');
  assert.deepEqual(errors, [], 'Browser errors');
  console.log('Shared theme, responsive account/workspace/editor pages, shadcn dialogs/tabs, focus, create/open, inspector edits, ports, header-aware Fit, autosave and reload passed.');
} finally {
  try {
    if (projectId && csrf) assert.equal((await context.request.delete(new URL(`/api/projects/${projectId}`, base).href, { headers: { Origin: base.origin, 'X-CSRF-Token': csrf } })).status(), 200);
    if (csrf) await context.request.post(new URL('/app/', base).href, { headers: { Origin: base.origin }, form: { csrf, action: 'logout' } });
  } finally { await browser.close(); }
}
