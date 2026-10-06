// Browser smoke check: IKO_CHECK_EMAIL/PASSWORD and Playwright are required.
// PLAYWRIGHT_MODULE can point to an existing Playwright installation's index.mjs.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const { IKO_CHECK_EMAIL: email, IKO_CHECK_PASSWORD: password, IKO_CHECK_SCREENSHOTS: screenshots } = process.env;
assert(email && password, 'Set IKO_CHECK_EMAIL and IKO_CHECK_PASSWORD');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = new URL(process.env.IKO_CHECK_URL ?? 'http://localhost:4322');
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ reducedMotion: 'reduce' });
const page = await context.newPage();
const errors = [];
let projectId;
page.on('pageerror', error => errors.push(error.message));
const fitsViewport = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Horizontal overflow');
if (screenshots) await mkdir(screenshots, { recursive: true });

try {
  const login = await context.request.post(new URL('/login/', base).href, {
    headers: { Origin: base.origin }, form: { email, password, next: '/app/library/' },
  });
  assert(login.url().endsWith('/app/library/'), 'Login failed');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base.href);
    await page.getByRole('heading', { name: 'Design connected systems.' }).waitFor();
    await fitsViewport();
    if (screenshots) await page.screenshot({ path: join(screenshots, `home-${width}.png`), fullPage: true });
    if (width === 1440) {
      for (const label of ['Workflow', 'Tools', 'Exports']) {
        const link = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: label, exact: true });
        await link.click();
        await page.waitForTimeout(200); // Allow the 150ms navigation debounce to settle.
        assert.equal(await link.getAttribute('aria-current'), 'location');
      }
    }
    await page.goto(new URL('/app/library/', base).href);
    await page.getByRole('heading', { name: 'Component library', exact: true }).waitFor();
    await fitsViewport();
    if (screenshots) await page.screenshot({ path: join(screenshots, `library-${width}.png`), fullPage: true });
    const search = page.getByRole('textbox', { name: 'Search library' });
    await search.fill('no-matching-equipment-987654321');
    await page.getByRole('status').waitFor();
    assert.equal(await page.locator('.manager-section:visible').count(), 0);
    await search.fill('');
    await page.getByRole('button', { name: /New preset$/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    assert.equal(await dialog.getAttribute('aria-modal'), 'true', 'Preset editor is not modal');
    assert.equal(await dialog.getAttribute('data-slot'), 'dialog-content', 'Preset editor is not using shadcn');
    for (let i = 0; i < 8; i++) await page.keyboard.press('Tab');
    assert(await dialog.evaluate(element => element.contains(document.activeElement)), 'Focus escaped the dialog');
    await fitsViewport();
    if (screenshots) await page.screenshot({ path: join(screenshots, `preset-${width}.png`) });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert(await page.getByRole('button', { name: /New preset$/ }).evaluate(element => element === document.activeElement), 'Focus was not restored');
  }
  await page.getByRole('button', { name: /New preset$/ }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Library smoke check preset');
  await page.getByRole('button', { name: 'Save preset', exact: true }).click();
  const saved = page.locator('.manager-item.saved').getByRole('button', { name: /Library smoke check preset/ });
  await saved.waitFor();
  await page.reload();
  await saved.waitFor();
  await saved.click();
  assert.equal(await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue(), 'Library smoke check preset');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  const original = page.getByRole('button', { name: 'Edit Generic Mixer', exact: true });
  await original.click();
  const inputs = page.locator('.group-editor').filter({ has: page.getByRole('heading', { name: 'Inputs', exact: true }) });
  assert.equal(await inputs.getByRole('spinbutton', { name: 'Port amount' }).inputValue(), '8');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Cancelled edit');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await original.waitFor();
  await original.click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Edited Generic Mixer');
  await page.getByLabel('Category', { exact: true }).selectOption('Custom');
  await inputs.getByRole('textbox', { name: 'Port type' }).fill('MIC');
  await inputs.getByRole('spinbutton', { name: 'Port amount' }).fill('6');
  await inputs.getByRole('combobox', { name: 'Signal type' }).selectOption('digital_audio');
  await page.locator('.emoji-picker-trigger').click();
  await page.getByRole('button', { name: 'Use 🎛️', exact: true }).click();
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  const edited = page.getByRole('button', { name: 'Edit Edited Generic Mixer', exact: true });
  await edited.waitFor();
  assert.equal(await original.count(), 0, 'Original was not replaced by the override');
  await page.reload();
  await edited.waitFor();
  await edited.click();
  assert.equal(await inputs.getByRole('spinbutton', { name: 'Port amount' }).inputValue(), '6');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('audiopatch-components')).filter(preset => preset.templateId === 'generic-mixer').length), 1, 'Saving again duplicated the override');
  const dashboard = await context.request.get(new URL('/app/', base).href);
  const csrf = (await dashboard.text()).match(/name="csrf" value="([^"]+)"/)?.[1];
  assert(csrf, 'Missing CSRF token');
  const created = await context.request.post(new URL('/app/', base).href, { headers: { Origin: base.origin }, form: { csrf, action: 'create', title: 'Library override smoke check' } });
  projectId = new URL(created.url()).pathname.match(/^\/app\/([^/]+)\/$/)?.[1];
  assert(projectId, 'Temporary project creation failed');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(created.url());
  await page.getByRole('textbox', { name: 'Search catalog' }).fill('Generic Mixer');
  assert.equal(await page.locator('.preset-add').count(), 1, 'Editor shows both the original and override');
  await page.getByRole('button', { name: /Edited Generic Mixer/ }).click();
  const device = page.locator('.device-layer > g').filter({ hasText: 'Edited Generic Mixer' });
  await device.waitFor();
  assert.equal(await device.locator('[data-side="input"]').count(), 6);
  assert.equal(await device.locator('[data-side="output"]').count(), 5);
  assert.equal(await device.locator('[data-side="input"]').first().getAttribute('fill'), '#2196F3');
  assert.equal(await device.locator('.node-header').getAttribute('fill'), '#334155');
  assert((await device.textContent()).includes('🎛️'), 'Edited icon was not applied');
  await page.goto(new URL('/app/library/', base).href);
  await edited.waitFor();
  page.once('dialog', dialog => dialog.accept());
  await page.locator('.manager-item.saved').filter({ has: edited }).getByRole('button', { name: 'Reset', exact: true }).click();
  await original.waitFor();
  assert.equal(await edited.count(), 0, 'Reset did not restore the built-in');
  await page.getByRole('tab', { name: 'Organization', exact: true }).click();
  await page.getByRole('textbox', { name: 'New section' }).fill('Smoke check section');
  await page.locator('.manager-add').first().getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('heading', { name: 'Smoke check section', exact: true }).waitFor();
  await page.getByRole('textbox', { name: 'New category' }).fill('Smoke check category');
  await page.locator('.manager-add').last().getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByText('Smoke check category', { exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Library', exact: true }).click();
  await page.getByRole('combobox', { name: 'Filter by source' }).selectOption('presets');
  assert.equal(await page.getByRole('button', { name: 'Edit Generic Mixer', exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Edit Library smoke check preset', exact: true }).waitFor();
  await page.getByRole('combobox', { name: 'Filter by category' }).selectOption('Custom');
  await page.getByRole('button', { name: 'Edit Library smoke check preset', exact: true }).waitFor();
  await page.reload();
  await page.getByRole('combobox', { name: 'Filter by category' }).selectOption('Smoke check category');
  await page.getByRole('heading', { name: 'No components found', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Generic Mixer', exact: true }).waitFor();
  await fitsViewport();
  assert.deepEqual(errors, [], 'Browser errors');
  console.log('Homepage, responsive library, preset editing, built-in overrides, canvas insertion, reset, and organization checks passed.');
} finally {
  try {
    const dashboard = await context.request.get(new URL('/app/', base).href);
    const csrf = (await dashboard.text()).match(/name="csrf" value="([^"]+)"/)?.[1];
    if (csrf && projectId) {
      const deleted = await context.request.delete(new URL(`/api/projects/${projectId}`, base).href, { headers: { Origin: base.origin, 'X-CSRF-Token': csrf } });
      assert.equal(deleted.status(), 200, 'Temporary project cleanup failed');
    }
    if (csrf) await context.request.post(new URL('/app/', base).href, { headers: { Origin: base.origin }, form: { csrf, action: 'logout' } });
  } finally {
    await browser.close();
  }
}
