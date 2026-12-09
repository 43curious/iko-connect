// Requires IKO_CHECK_EMAIL/PASSWORD and Playwright (or PLAYWRIGHT_MODULE).
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
const { IKO_CHECK_EMAIL: email, IKO_CHECK_PASSWORD: password, IKO_CHECK_SCREENSHOTS: screenshots } = process.env;
assert(email && password, 'Set IKO_CHECK_EMAIL and IKO_CHECK_PASSWORD');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = new URL(process.env.IKO_CHECK_URL ?? 'http://localhost:4322');
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage(), errors = [], writes = [];
page.on('pageerror', error => errors.push(error.message));
page.on('response', response => { if (response.request().method() === 'PUT') writes.push(response.status()); });
let projectId, csrf;
const device = (id, x, y, side) => ({ id, label: id, category: 'Video', headerColor: '#3b82f6', position: { x, y }, ports: [1, 2].map(i => ({ id: `${side}-${i}`, label: `SDI ${i}`, side, signalType: 'sdi' })) });
const project = async () => (await context.request.get(new URL(`/api/projects/${projectId}`, base).href)).json();
const waitRouted = () => page.waitForFunction(() => document.querySelectorAll('.cable-layer .edge .edge-stroke').length === 1 && !document.querySelector('.routing-badge') && !document.querySelector('.edge-unroutable'));
const waitPins = async expected => {
  for (let i = 0; i < 100; i++) {
    const saved = await project();
    if (JSON.stringify(saved.document.edges[0]?.waypoints) === JSON.stringify(expected)) {
      await page.getByRole('status', { name: 'Project saved', exact: true }).waitFor();
      const confirmed = await project();
      if (JSON.stringify(confirmed.document.edges[0]?.waypoints) === JSON.stringify(expected)) return confirmed.document;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.deepEqual((await project()).document.edges[0]?.waypoints, expected, 'Manual pins were not saved');
};
const selectCable = async () => { await page.getByRole('button', { name: 'Select cable Test cable', exact: true }).focus(); await page.keyboard.press('Enter'); };
const edit = async () => { await selectCable(); await page.locator('.route-edit-handles').waitFor(); };
const screen = point => page.locator('svg.canvas').evaluate((svg, p) => {
  const transformed = new DOMPoint(p.x, p.y).matrixTransform(svg.querySelector('g[transform]').getScreenCTM());
  return { x: transformed.x, y: transformed.y };
}, point);
const place = async point => { await page.getByRole('button', { name: 'Add bend', exact: true }).click(); const p = await screen(point); await page.mouse.click(p.x, p.y); };
const readHandles = () => page.locator('.route-bend').evaluateAll(circles => circles.map(circle => ({ x: circle.cx.baseVal.value, y: circle.cy.baseVal.value })));
const showSidebar = async () => { const button = page.getByRole('button', { name: 'Show sidebar', exact: true }); if (await button.count()) await button.click(); };
const dragRun = async (delta, cancel = false) => {
  const box = await page.locator('.route-run').first().boundingBox();
  const zoom = await page.locator('svg.canvas g[transform]').first().evaluate(g => g.getCTM().a);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + delta * zoom, box.y + box.height / 2, { steps: 8 });
  assert.equal((await project()).document.edges[0].waypoints, undefined, 'Dragging saved a temporary preview');
  if (cancel === 'escape') await page.keyboard.press('Escape');
  else if (cancel) await page.locator('.route-run').first().evaluate(rect => rect.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })));
  await page.mouse.up();
};
try {
  const login = await context.request.post(new URL('/login/', base).href, { headers: { Origin: base.origin }, form: { email, password, next: '/app/' } });
  assert(login.url().endsWith('/app/'), 'Login failed');
  csrf = (await login.text()).match(/name="csrf" value="([^"]+)"/)?.[1];
  assert(csrf, 'Missing CSRF token');
  const created = await context.request.post(new URL('/app/', base).href, { headers: { Origin: base.origin }, form: { csrf, action: 'create', title: 'Manual routing check' } });
  projectId = new URL(created.url()).pathname.match(/^\/app\/([^/]+)\/$/)?.[1];
  assert(projectId, 'Temporary project creation failed');
  const nodes = [device('Source', 0, 240, 'output'), device('Target', 720, 384, 'input'), device('Blocker', 432, 600, 'output')];
  const edge = { id: 'cable', label: 'Test cable', sourceNodeId: 'Source', sourcePortId: 'output-1', targetNodeId: 'Target', targetPortId: 'input-1' };
  const document = { nodes, edges: [edge], spaces: [], vlans: [], viewport: { x: 80, y: 0, zoom: 1 }, routing: 'manual' };
  const stored = await context.request.put(new URL(`/api/projects/${projectId}`, base).href, { headers: { Origin: base.origin, 'X-CSRF-Token': csrf }, data: { document, revision: 1 } });
  assert.equal(stored.status(), 200);
  await page.goto(created.url());
  await page.getByRole('textbox', { name: 'Search catalog' }).waitFor(); await waitRouted();
  const routingSwitch = page.getByRole('switch', { name: 'Automatic routing', exact: true });
  assert.equal(await routingSwitch.isChecked(), false, 'A manual document should open with automatic routing off');
  assert.equal(await page.evaluate(() => localStorage.getItem('iko-connect-automatic-routing')), null, 'Fresh browser unexpectedly has a routing preference');
  assert.equal(await page.evaluate(() => performance.getEntriesByName('iko-connect:cable-routing').length), 0, 'Manual mode ran a routing Worker job');
  await page.reload(); await waitRouted();
  assert.equal(await routingSwitch.isChecked(), false, 'Refresh enabled automatic routing on a manual document');
  assert.equal(await page.evaluate(() => performance.getEntriesByName('iko-connect:cable-routing').length), 0);
  await page.getByRole('button', { name: 'Hide sidebar', exact: true }).click();
  const pathBeforeSelect = await page.locator('.cable-layer .edge path').first().getAttribute('d');
  const cablePoint = await page.locator('.cable-layer .edge path').first().evaluate(path => {
    const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
    return { x: point.x, y: point.y };
  });
  await page.mouse.click(cablePoint.x, cablePoint.y);
  await page.locator('.route-edit-handles').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Edit route', exact: true }).count(), 0, 'Cable editing still requires an extra button');
  assert.equal(await page.locator('.cable-layer .edge path').first().getAttribute('d'), pathBeforeSelect, 'Selecting rerouted the cable');
  assert.equal((await project()).document.edges[0].waypoints, undefined, 'Selecting changed the document');
  const initial = await readHandles(); assert.equal(initial.length, 2);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.route-edit-handles').count(), 0, 'Escape did not finish editing');
  await edit(); // Keyboard selection must also expose handles without another button.
  const insertionPoint = await page.locator('.cable-layer .edge path').first().evaluate(path => {
    const point = path.getPointAtLength(path.getTotalLength() * .82).matrixTransform(path.getScreenCTM());
    return { x: point.x, y: point.y };
  });
  await page.mouse.dblclick(insertionPoint.x, insertionPoint.y);
  assert.equal((await readHandles()).length, initial.length + 1, 'Double-click did not insert a bend');
  await waitPins(await readHandles());
  await page.keyboard.press('Control+z'); await waitPins(undefined); await edit();
  await page.getByRole('button', { name: 'Add bend', exact: true }).click();
  const previewPoint = await screen({ x: initial[0].x + 64, y: (initial[0].y + initial[1].y) / 2 });
  await page.mouse.move(previewPoint.x, previewPoint.y);
  await page.locator('.route-bend-preview').waitFor();
  assert.equal((await project()).document.edges[0].waypoints, undefined, 'Placement preview saved bends');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.route-bend-preview').count(), 0, 'Escape did not cancel placement');
  assert.equal(await page.locator('.route-edit-handles').count(), 1, 'Cancelling placement lost the cable selection');
  const delta = initial[0].x > 320 ? -32 : 32;
  await dragRun(delta, true);
  assert.deepEqual(await readHandles(), initial, 'Cancelled drag changed pins');
  await dragRun(delta, 'escape');
  assert.deepEqual(await readHandles(), initial, 'Escape committed a drag');
  assert.equal(await page.locator('.cable-layer .edge path').first().getAttribute('d'), pathBeforeSelect, 'Escape did not restore the cable preview');
  await dragRun(delta);
  let expected = initial.map(point => ({ x: point.x + delta, y: point.y }));
  await waitPins(expected); await waitRouted();
  const pathAfter = await page.locator('.cable-layer .edge path').first().getAttribute('d');
  await page.keyboard.press('Control+z'); await waitPins(undefined); await waitRouted();
  assert.notEqual(await page.locator('.cable-layer .edge path').first().getAttribute('d'), pathAfter, 'Run drag did not change the rendered cable');
  await page.keyboard.press('Control+Shift+z'); await waitPins(expected); await waitRouted();
  await edit();
  const added = { x: Math.round((expected[0].x + 48) / 8) * 8, y: Math.round((expected[0].y + expected[1].y) / 16) * 8 };
  await place(added); expected = [expected[0], added, expected[1]];
  await page.waitForFunction(() => document.activeElement?.classList.contains('route-bend'));
  await waitPins(expected); await waitRouted();
  await page.locator('.route-bend').nth(1).dblclick();
  await waitPins([expected[0], expected[2]]);
  await page.keyboard.press('Control+z'); await waitPins(expected); await edit();
  await page.locator('.route-bend').nth(1).focus(); await page.keyboard.press('ArrowLeft');
  expected = expected.map((point, i) => i === 1 ? { ...point, x: point.x - 8 } : point);
  await waitPins(expected); await waitRouted();
  await page.keyboard.press('Control+Backspace'); expected = [expected[0], expected[2]];
  await waitPins(expected); await waitRouted();
  await page.locator('.route-run').first().focus(); await page.keyboard.press('ArrowRight');
  expected = expected.map(point => ({ ...point, x: point.x + 8 }));
  await waitPins(expected); await waitRouted();
  assert.equal(await page.evaluate(() => performance.getEntriesByName('iko-connect:cable-routing').length), 0, 'Manual editing invoked the automatic router');
  await routingSwitch.check(); await waitRouted();
  await place({ x: 528, y: 672 });
  await page.locator('.edge-blocked').waitFor();
  await page.getByText('This cable cannot avoid every component', { exact: false }).waitFor();
  assert.equal(await page.locator('.route-bend').count(), 3, 'Blocked route lost its editing handles');
  assert.equal(await page.locator('.edge-blocked .edge-stroke').getAttribute('stroke-dasharray'), '6 4', 'Blocked cable is not drawn dashed');
  const blockedPins = await readHandles(); await waitPins(blockedPins);
  await routingSwitch.uncheck(); await waitRouted();
  // The routing mode is saved in the document: wait for it before reloading.
  for (let i = 0; i < 100 && (await project()).document.routing !== 'manual'; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal((await project()).document.routing, 'manual', 'Turning automatic routing off was not saved');
  assert.equal(await page.getByRole('button', { name: 'Clear bends', exact: true }).count(), 1);
  assert.deepEqual((await project()).document.edges[0].waypoints, blockedPins, 'Toggle changed manual pins');
  assert.match(await page.locator('.cable-layer .edge path').last().getAttribute('d'), /H528 V672/, 'Disabled router did not draw the blocked pin');
  await page.reload(); await waitRouted();
  assert.equal(await routingSwitch.isChecked(), false, 'Refresh re-enabled automatic routing');
  assert.equal(await page.evaluate(() => performance.getEntriesByName('iko-connect:cable-routing').length), 0, 'Disabled router still ran a Worker job');
  await routingSwitch.check(); await page.locator('.edge-blocked').waitFor();
  await edit();
  assert.deepEqual(await readHandles(), blockedPins, 'Re-enabling routing moved pins');
  await page.locator('.route-bend').nth(blockedPins.findIndex(p => p.x === 528 && p.y === 672)).focus();
  await page.getByRole('button', { name: 'Remove bend', exact: true }).click();
  await waitPins(expected); await waitRouted();
  if (screenshots) { await mkdir(screenshots, { recursive: true }); await page.screenshot({ path: join(screenshots, 'manual-routing.png') }); }
  await showSidebar();
  await page.getByRole('tablist', { name: 'Sidebar sections' }).getByRole('tab', { name: 'Export', exact: true }).click();
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download SVG', exact: true }).click();
  const svg = await readFile(await (await download).path(), 'utf8');
  assert(!svg.includes('route-edit-handles') && !svg.includes('route-bend') && !svg.includes('route-run'), 'SVG exported editing controls');
  await page.getByRole('button', { name: 'Close connection details', exact: true }).click();
  assert.equal(await page.locator('.route-bend').count(), 0);
  await page.reload(); await waitRouted();
  assert.equal(await routingSwitch.isChecked(), true, 'Refresh lost the explicit automatic-routing opt-in');
  await edit();
  assert.deepEqual(await readHandles(), expected, 'Reload lost manual pins');
  await page.getByRole('button', { name: 'Reset to automatic', exact: true }).click(); await waitPins(undefined); await waitRouted();
  await page.keyboard.press('Control+z'); await waitPins(expected); await waitRouted();
  const saved = await waitPins(expected);
  assert.deepEqual(saved.nodes, nodes, 'Manual editing moved components');
  assert.deepEqual(saved.edges.map(({ waypoints, ...rest }) => rest), [edge], 'Manual editing changed connections');
  // The global toggle must remain reachable without horizontal overflow on mobile.
  await page.setViewportSize({ width: 390, height: 844 });
  const hideSidebar = page.getByRole('button', { name: 'Hide sidebar', exact: true });
  if (await hideSidebar.count()) await hideSidebar.click();
  const toggleBox = await routingSwitch.boundingBox();
  assert(toggleBox.x >= 0 && toggleBox.x + toggleBox.width <= 390, 'Routing toggle overflowed mobile viewport');
  await routingSwitch.uncheck(); await waitRouted(); await routingSwitch.check(); await waitRouted();
  await page.setViewportSize({ width: 1440, height: 900 });
  // Viewer-only imports must not expose editing or save over the project.
  await showSidebar();
  await page.getByRole('tablist', { name: 'Sidebar sections' }).getByRole('tab', { name: 'Export', exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: 'viewer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ type: 'iko-connect', version: 1, readOnly: true, canvas: saved })) });
  await page.getByText('Read-only view', { exact: true }).waitFor(); await selectCable();
  assert.equal(await page.getByRole('button', { name: 'Add bend', exact: true }).count(), 0);
  assert.equal(await page.locator('.route-bend').count(), 0);
  assert.deepEqual(errors, [], 'Browser errors');
  console.log('First-click/keyboard cable editing, no route change on selection, manual documents open with automatic routing off, no Worker jobs during manual editing, opt-in persistence, mobile controls, cancellation, undo/redo, blocked-route recovery, autosave/reload/reset, SVG export, and read-only guards passed.');
} catch (error) {
  console.error('Manual routing failure:', { writes, errors, ...(await page.evaluate(id => ({ status: document.querySelector('.save-status')?.getAttribute('aria-label'), panel: document.querySelector('.connection-info')?.textContent, draft: localStorage.getItem(`iko-connect-draft:${id}`) }), projectId).catch(() => ({}))) });
  if (screenshots) { await mkdir(screenshots, { recursive: true }); await page.screenshot({ path: join(screenshots, 'manual-routing-failure.png') }); }
  throw error;
} finally {
  try {
    if (projectId && csrf) assert.equal((await context.request.delete(new URL(`/api/projects/${projectId}`, base).href, { headers: { Origin: base.origin, 'X-CSRF-Token': csrf } })).status(), 200, 'Temporary project cleanup failed');
    if (csrf) await context.request.post(new URL('/app/', base).href, { headers: { Origin: base.origin }, form: { csrf, action: 'logout' } });
  } finally { await browser.close(); }
}
