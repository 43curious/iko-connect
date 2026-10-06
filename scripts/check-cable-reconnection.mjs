// Requires IKO_CHECK_EMAIL/PASSWORD and Playwright (or PLAYWRIGHT_MODULE).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { IKO_CHECK_EMAIL: email, IKO_CHECK_PASSWORD: password } = process.env;
assert(email && password, 'Set IKO_CHECK_EMAIL and IKO_CHECK_PASSWORD');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = new URL(process.env.IKO_CHECK_URL ?? 'http://localhost:4322');
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const page = await context.newPage(), errors = [];
page.on('pageerror', error => errors.push(error.message));
let projectId, csrf;
const device = (id, x, y, side, signalType = 'sdi') => ({ id, label: id, category: 'Video', headerColor: '#3b82f6', position: { x, y }, ports: [0, 1, 2].map(i => ({ id: `${id}-${i}`, label: `${id} ${i + 1}`, side, signalType })) });
const nodes = [device('source', 0, 240, 'output'), device('old', 720, 240, 'input'), device('new', 720, 504, 'input'), device('new-source', 0, 600, 'output'), device('wrong', 1008, 504, 'input', 'analog_audio')];
const cables = [0, 1].map(i => ({ id: `cable-${i}`, label: `Circuit ${i + 1}`, sourceNodeId: 'source', sourcePortId: `source-${i}`, targetNodeId: 'old', targetPortId: `old-${i}`, waypoints: [{ x: 480 + i * 8, y: 288 + i * 24 }, { x: 480 + i * 8, y: 384 + i * 24 }, { x: 672, y: 384 + i * 24 }] }));
const keep = { id: 'keep', sourceNodeId: 'source', sourcePortId: 'source-2', targetNodeId: 'new', targetPortId: 'new-2', waypoints: [{ x: 624, y: 336 }, { x: 624, y: 600 }] };
const original = [...cables, keep];
const project = async () => (await context.request.get(new URL(`/api/projects/${projectId}`, base).href)).json();
const waitEdges = async expected => {
  for (let i = 0; i < 100; i++) {
    const saved = await project();
    if (JSON.stringify(saved.document.edges) === JSON.stringify(expected)) {
      await page.getByRole('status', { name: 'Project saved', exact: true }).waitFor();
      if (JSON.stringify((await project()).document.edges) === JSON.stringify(expected)) return;
    }
    await page.waitForTimeout(100);
  }
  assert.deepEqual((await project()).document.edges, expected);
};
const screen = point => page.locator('svg.canvas').evaluate((svg, p) => { const transformed = new DOMPoint(p.x, p.y).matrixTransform(svg.querySelector('g[transform]').getScreenCTM()); return { x: transformed.x, y: transformed.y }; }, point);
const port = (node, number = 0) => page.locator(`.device-layer [data-node-id="${node}"] [data-port-id="${node}-${number}"]`);
const center = async locator => { const box = await locator.boundingBox(); assert(box); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
const drag = async (from, to, cancel = false) => {
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 12 });
  if (cancel) await page.locator('svg.canvas').evaluate(svg => svg.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })));
  await page.mouse.up();
};
const selectBatch = async () => {
  const from = await screen({ x: 452, y: 350 }), to = await screen({ x: 508, y: 425 });
  await drag(from, to);
  await page.getByRole('complementary', { name: 'Selected cables', exact: true }).waitFor();
  assert.equal(await page.locator('.cable-layer [aria-pressed="true"]').count(), 2);
};
try {
  const login = await context.request.post(new URL('/login/', base).href, { headers: { Origin: base.origin }, form: { email, password, next: '/app/' } });
  assert(login.url().endsWith('/app/'), 'Login failed');
  csrf = (await login.text()).match(/name="csrf" value="([^"]+)"/)?.[1]; assert(csrf);
  const created = await context.request.post(new URL('/app/', base).href, { headers: { Origin: base.origin }, form: { csrf, action: 'create', title: 'Cable reconnection check' } });
  projectId = new URL(created.url()).pathname.match(/^\/app\/([^/]+)\/$/)?.[1]; assert(projectId);
  const document = { nodes, edges: original, spaces: [], vlans: [], viewport: { x: 80, y: 0, zoom: 1 } };
  assert.equal((await context.request.put(new URL(`/api/projects/${projectId}`, base).href, { headers: { Origin: base.origin, 'X-CSRF-Token': csrf }, data: { document, revision: 1 } })).status(), 200);
  await page.goto(created.url()); await page.getByRole('textbox', { name: 'Search catalog' }).waitFor();
  await page.getByRole('button', { name: 'Hide sidebar', exact: true }).click();
  // A body drag reconnects the nearest end directly, without an extra mode button.
  await drag(await screen({ x: 700, y: 288 }), await center(port('new', 0)));
  const single = [{ ...cables[0], targetNodeId: 'new', targetPortId: 'new-0' }, cables[1], keep];
  await waitEdges(single);
  await page.keyboard.press('Control+z'); await waitEdges(original);
  // Marquee selection only intersects the two existing cable trunks.
  await selectBatch();
  const endpoint = page.getByRole('button', { name: 'Reconnect target of Circuit 1', exact: true });
  await drag(await center(endpoint), await center(port('new', 0)), true);
  assert.deepEqual((await project()).document.edges, original, 'Cancelled batch changed connections');
  await drag(await center(endpoint), await center(port('wrong', 0)));
  await page.getByRole('status').filter({ hasText: /incompatible/ }).waitFor();
  assert.deepEqual((await project()).document.edges, original, 'Incompatible batch changed connections');
  await drag(await center(endpoint), await center(port('new', 1)));
  await page.getByRole('status').filter({ hasText: /occupied/ }).waitFor();
  assert.deepEqual((await project()).document.edges, original, 'Occupied sockets were replaced');
  const from = await center(endpoint), to = await screen({ x: 752, y: 552 }); // Drop on the component body.
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 10 });
  assert.equal(await page.locator('.cable-reconnect-preview path').count(), 2, 'Batch preview is missing');
  assert.deepEqual((await project()).document.edges, original, 'Dragging persisted a temporary preview');
  await page.mouse.up();
  const batch = [...cables.map((edge, i) => ({ ...edge, targetNodeId: 'new', targetPortId: `new-${i}` })), keep];
  await waitEdges(batch);
  await page.keyboard.press('Control+z'); await waitEdges(original); // One undo must restore both ends.
  await page.keyboard.press('Control+Shift+z'); await waitEdges(batch);
  assert.deepEqual((await project()).document.nodes, nodes, 'Reconnection moved devices');
  // Keyboard port activation supports the same atomic source-end operation.
  await page.getByRole('button', { name: 'Select cable Circuit 1', exact: true }).focus(); await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Select cable Circuit 2', exact: true }).focus(); await page.keyboard.press('Shift+Enter');
  assert.equal(await page.locator('.cable-layer [aria-pressed="true"]').count(), 2);
  await page.getByRole('button', { name: 'Reconnect sources', exact: true }).click();
  await port('new-source', 0).focus(); await page.keyboard.press('Enter');
  const sourced = [...batch.slice(0, 2).map((edge, i) => ({ ...edge, sourceNodeId: 'new-source', sourcePortId: `new-source-${i}` })), keep];
  await waitEdges(sourced);
  await page.reload(); await page.getByRole('textbox', { name: 'Search catalog' }).waitFor();
  await waitEdges(sourced);
  await page.getByRole('button', { name: 'Hide sidebar', exact: true }).click();
  await page.getByRole('button', { name: 'Select cable Circuit 1', exact: true }).focus(); await page.keyboard.press('Enter');
  // Mobile endpoint handles remain draggable at the fitted zoom.
  await page.setViewportSize({ width: 390, height: 844 }); await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Reconnect target of Circuit 1"]')?.getBoundingClientRect().right < innerWidth);
  const mobileFrom = await center(page.getByRole('button', { name: 'Reconnect target of Circuit 1', exact: true })), mobileTo = await center(port('old', 0));
  await drag(mobileFrom, mobileTo);
  const mobile = [{ ...sourced[0], targetNodeId: 'old', targetPortId: 'old-0' }, ...sourced.slice(1)];
  await waitEdges(mobile);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Show sidebar', exact: true }).click();
  await page.getByRole('tab', { name: 'Export', exact: true }).click();
  const pendingDownload = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download SVG', exact: true }).click();
  const svg = await readFile(await (await pendingDownload).path(), 'utf8');
  assert(!svg.includes('cable-reconnect-handles') && !svg.includes('route-edit-handles'), 'SVG exported interaction handles');
  await page.locator('input[type="file"]').setInputFiles({ name: 'viewer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ type: 'iko-connect', version: 1, readOnly: true, canvas: { ...document, edges: mobile } })) });
  await page.getByText('Read-only view', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Select cable Circuit 1', exact: true }).focus(); await page.keyboard.press('Enter');
  assert.equal(await page.locator('.cable-end').count(), 0, 'Viewer exposed reconnection handles');
  assert.equal(await page.evaluate(() => performance.getEntriesByName('iko-connect:cable-routing').length), 0, 'Reconnection invoked automatic routing');
  assert.deepEqual(errors, []);
  console.log('Body/endpoint reconnection, marquee/Shift selection, atomic batches, cancellation, incompatible/occupied ports, source/target moves, retained pins/labels, one-step undo/redo, persistence, mobile handles, SVG export and viewer guards passed.');
} catch (error) {
  console.error('Reconnection failure:', errors, await page.locator('.cable-reconnect-status').allTextContents()); throw error;
} finally {
  try {
    if (projectId && csrf) assert.equal((await context.request.delete(new URL(`/api/projects/${projectId}`, base).href, { headers: { Origin: base.origin, 'X-CSRF-Token': csrf } })).status(), 200);
    if (csrf) await context.request.post(new URL('/app/', base).href, { headers: { Origin: base.origin }, form: { csrf, action: 'logout' } });
  } finally { await browser.close(); }
}
