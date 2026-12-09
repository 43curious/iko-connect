import type { Page } from '@playwright/test';
import { test, expect, diagram } from './fixtures';

/** Records every Content-Security-Policy violation, in the page and in its frames. */
const watchPolicy = async (page: Page) => {
  const violations: string[] = [];
  page.on('console', message => { if (/Content Security Policy/i.test(message.text())) violations.push(`${new URL(page.url()).pathname}: ${message.text().slice(0, 120)}`); });
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', event => console.error(`Content Security Policy: ${event.violatedDirective} blocked ${event.blockedURI || 'inline'}`)));
  return violations;
};

test('pages send security headers and run without Content-Security-Policy violations', async ({ page, browser, request, csrf, createProject }) => {
  const violations = await watchPolicy(page);
  const home = (await page.goto('/'))!;
  const headers = home.headers();
  expect(headers['strict-transport-security']).toBe('max-age=31536000');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  const policy = headers['content-security-policy'];
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("object-src 'none'");
  expect(policy).toMatch(/script-src 'self' 'sha256-/);
  expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/);

  // The dashboard's bundled script offers to import a project left in this browser.
  await page.evaluate(document => localStorage.setItem('audiopatch-graph', JSON.stringify(document)), diagram(2, 1));
  await page.goto('/app/');
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Import your browser project' })).toBeVisible();
  await page.locator('[data-import-form] input').fill('Imported under CSP');
  await page.locator('[data-import-form] button').click();
  await expect(page).toHaveURL(/\/app\/[^/]+\/$/);
  await expect(page.locator('.node-header-label')).toHaveCount(2);
  // Deleting still asks first (the confirmation is no longer an inline handler).
  await page.goto('/app/');
  const imported = page.getByRole('heading', { name: 'Imported under CSP' });
  await page.getByLabel('Project actions for Imported under CSP').click();
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'Delete project' }).click();
  await expect(imported).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Delete project' }).click();
  await expect(imported).toHaveCount(0);

  // The editor hydrates React islands and routes cables in a Worker.
  const id = await createProject(diagram(6, 5));
  await page.goto(`/app/${id}/`);
  await expect(page.locator('.cable-layer .edge-stroke')).toHaveCount(5);
  await expect(page.locator('.routing-badge')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Export', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download SVG', exact: true }).click();
  await download;

  // The read-only view also prints through an iframe with its own stylesheet.
  const shared = await request.post(`/api/projects/${id}/share`, { headers: { Origin: 'https://localhost:4361', 'X-CSRF-Token': csrf }, data: { automaticRouting: true } });
  expect(shared.status()).toBe(200);
  const viewer = await browser.newPage({ ignoreHTTPSErrors: true, storageState: { cookies: [], origins: [] } });
  try {
    const viewerViolations = await watchPolicy(viewer);
    await viewer.addInitScript(() => { window.print = () => {}; });
    await viewer.goto((await shared.json()).path);
    await expect(viewer.locator('.node-header-label')).toHaveCount(6);
    await viewer.getByRole('button', { name: 'Print or save as PDF', exact: true }).click();
    const frame = viewer.locator('iframe[aria-hidden="true"]');
    await expect(frame).toHaveCount(1);
    // The print stylesheet applied: its SVG fills the frame width.
    await expect.poll(() => frame.contentFrame().locator('svg').first().evaluate(svg => getComputedStyle(svg).display)).toBe('block');
    expect(viewerViolations).toEqual([]);
  } finally {
    await viewer.close();
  }
  expect(violations).toEqual([]);
});
