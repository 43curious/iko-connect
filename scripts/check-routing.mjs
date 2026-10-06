// Requires IKO_CHECK_EMAIL/PASSWORD and Playwright (or PLAYWRIGHT_MODULE).
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
const { IKO_CHECK_EMAIL: email, IKO_CHECK_PASSWORD: password, IKO_CHECK_SCREENSHOTS: screenshots } = process.env;
assert(email && password, 'Set IKO_CHECK_EMAIL and IKO_CHECK_PASSWORD');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = new URL(process.env.IKO_CHECK_URL ?? 'http://localhost:4322');
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage(), errors = [];
page.on('pageerror', error => errors.push(error.message));
let projectId, csrf;
const device = (id, x, side, amount) => ({ id, label: id, category: 'Video', headerColor: '#3b82f6', position: { x, y: 0 }, ports: Array.from({ length: amount }, (_, i) => ({ id: `${side}-${i + 1}`, label: `SDI ${i + 1}`, side, signalType: 'sdi' })) });
const project = async () => (await context.request.get(new URL(`/api/projects/${projectId}`, base).href)).json();
const positions = nodes => nodes.map(node => [node.id, node.position]).sort(([a], [b]) => a.localeCompare(b));
const waitSaved = () => page.getByRole('status', { name: 'Project saved', exact: true }).waitFor();
const waitRouted = rounded => page.waitForFunction(rounded => {
  const paths = [...document.querySelectorAll('.cable-layer .edge path:nth-of-type(3)')];
  return paths.length === 16 && (!rounded || paths.every(path => (path.getAttribute('d').match(/Q/g) ?? []).length === 4))
    && !document.querySelector('.routing-badge') && !document.querySelector('.edge-unroutable');
}, rounded);
try {
  const login = await context.request.post(new URL('/login/', base).href, { headers: { Origin: base.origin }, form: { email, password, next: '/app/' } });
  assert(login.url().endsWith('/app/'), 'Login failed');
  csrf = (await login.text()).match(/name="csrf" value="([^"]+)"/)?.[1];
  assert(csrf, 'Missing CSRF token');
  const created = await context.request.post(new URL('/app/', base).href, { headers: { Origin: base.origin }, form: { csrf, action: 'create', title: 'Bundle routing check' } });
  projectId = new URL(created.url()).pathname.match(/^\/app\/([^/]+)\/$/)?.[1];
  assert(projectId, 'Temporary project creation failed');
  const nodes = [device('Video matrix', 0, 'output', 16), device('Signal processor', 800, 'input', 16), device('Equipment', 400, 'output', 20)];
  const document = { nodes, edges: Array.from({ length: 16 }, (_, i) => ({ id: `cable-${i + 1}`, sourceNodeId: nodes[0].id, sourcePortId: `output-${i + 1}`, targetNodeId: nodes[1].id, targetPortId: `input-${i + 1}` })), spaces: [], vlans: [], viewport: { x: 100, y: 200, zoom: 1 } };
  const stored = await context.request.put(new URL(`/api/projects/${projectId}`, base).href, { headers: { Origin: base.origin, 'X-CSRF-Token': csrf }, data: { document, revision: 1 } });
  assert.equal(stored.status(), 200);
  await page.goto(created.url());
  await page.getByRole('textbox', { name: 'Search catalog' }).waitFor();
  await page.getByRole('switch', { name: 'Automatic routing', exact: true }).check();
  await waitRouted(true);
  await page.getByRole('button', { name: 'Hide sidebar', exact: true }).click();
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const bounds = await page.locator('.cable-layer').boundingBox();
  assert(bounds.y >= 48 && bounds.y + bounds.height <= 852, 'Fit clipped or crowded the outer cable bank');
  if (screenshots) { await mkdir(screenshots, { recursive: true }); await page.screenshot({ path: join(screenshots, 'routing-bundle-16.png') }); }
  await page.getByRole('button', { name: 'Show sidebar', exact: true }).click();
  await page.getByRole('tablist', { name: 'Sidebar sections' }).getByRole('tab', { name: 'Project', exact: true }).click();
  await page.getByRole('button', { name: 'Auto align', exact: true }).click();
  await waitSaved(); await waitRouted(false);
  const expected = positions((await project()).document.nodes);
  await page.getByRole('button', { name: 'Auto align', exact: true }).click();
  await waitSaved();
  assert.deepEqual(positions((await project()).document.nodes), expected, 'Repeated alignment drifted');
  await page.keyboard.press('Control+z');
  await waitRouted(true);
  await page.keyboard.press('Control+Shift+z');
  await waitSaved();
  const redone = await project();
  assert.deepEqual(positions(redone.document.nodes), expected, 'Redo changed alignment');
  assert.deepEqual(redone.document.edges, document.edges, 'Alignment changed connections');
  await page.reload();
  await page.getByRole('textbox', { name: 'Search catalog' }).waitFor();
  await waitRouted(false);
  assert.deepEqual(errors, [], 'Browser errors');
  console.log('Parallel rounded bundle, outer-bank framing, auto-align, repeat alignment, undo/redo, autosave, and reload passed.');
} finally {
  try {
    if (projectId && csrf) {
      const deleted = await context.request.delete(new URL(`/api/projects/${projectId}`, base).href, { headers: { Origin: base.origin, 'X-CSRF-Token': csrf } });
      assert.equal(deleted.status(), 200, 'Temporary project cleanup failed');
    }
    if (csrf) await context.request.post(new URL('/app/', base).href, { headers: { Origin: base.origin }, form: { csrf, action: 'logout' } });
  } finally { await browser.close(); }
}
