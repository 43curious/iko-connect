import { test, expect, diagram } from './fixtures';

test('owners share and revoke a canvas; anonymous viewers can navigate without editing or saving', async ({ page, browser, request, createProject }, info) => {
  const document = diagram(2, 1), id = await createProject(document);
  await page.goto(`/app/${id}/`);
  await page.getByRole('tab', { name: 'Export', exact: true }).click();
  await page.getByRole('button', { name: 'Create view link', exact: true }).click();
  const link = page.getByRole('textbox', { name: 'Read-only project link' });
  await expect(link).toHaveValue(/\/view\/[A-Za-z0-9_-]{43}\/$/);
  const url = await link.inputValue();
  const scriptBytes = () => performance.getEntriesByType('resource').reduce((total, entry) => total + (/\.js(?:$|\?)/.test(entry.name) ? (entry as PerformanceResourceTiming).decodedBodySize : 0), 0);
  const editorScriptBytes = await page.evaluate(scriptBytes);
  // A recipient's editing preferences/drafts must never affect a shared project.
  const context = await browser.newContext({ ignoreHTTPSErrors: true, storageState: { cookies: [], origins: [{
    origin: new URL(url).origin, localStorage: [
      { name: 'iko-connect-automatic-routing', value: 'true' },
      { name: `iko-connect-draft:${id}`, value: JSON.stringify({ revision: 1, document: { ...document, nodes: [] } }) },
    ],
  }] } });
  try {
    const viewer = await context.newPage(), writes: string[] = [], editorRequests: string[] = [], errors: string[] = [];
    viewer.on('pageerror', error => errors.push(error.message));
    viewer.on('request', req => {
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method())) writes.push(req.url());
      if (/FloatingToolbar\.|\/api\/library|routing\.worker/.test(req.url())) editorRequests.push(req.url());
    });
    const response = (await viewer.goto(url))!;
    expect(response.headers()['cache-control']).toBe('no-store');
    expect(response.headers()['referrer-policy']).toBe('no-referrer');
    await expect(viewer.locator('.node-header-label')).toHaveCount(2);
    await expect(viewer.getByText('Read-only view', { exact: true })).toBeVisible();
    await expect(viewer.getByLabel('Editor sidebar')).toHaveCount(0);
    await expect(viewer.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
    await expect(viewer.getByRole('switch')).toHaveCount(0);
    expect(await viewer.locator('meta[name="iko-csrf"], meta[name="iko-account"]').count()).toBe(0);
    const node = viewer.locator('.device-layer > [data-node-id="device-0"]');
    const position = await node.getAttribute('transform');
    const header = node.locator('.node-header');
    await header.dblclick();
    await expect(viewer.locator('input, textarea, [contenteditable="true"]')).toHaveCount(0);
    const box = (await header.boundingBox())!;
    const scene = viewer.locator('[data-canvas-scene]'), beforePan = await scene.getAttribute('transform');
    await viewer.mouse.move(box.x + 10, box.y + 10); await viewer.mouse.down();
    await viewer.mouse.move(box.x + 110, box.y + 70, { steps: 5 }); await viewer.mouse.up();
    await expect(scene).not.toHaveAttribute('transform', beforePan!);
    await expect(node).toHaveAttribute('transform', position!);
    await viewer.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await viewer.getByRole('button', { name: 'Fit', exact: true }).click();
    await viewer.locator('[data-edge-id="cable-0"]').press('Enter');
    await expect(viewer.getByLabel('Selected cable connection', { exact: true })).toBeVisible();
    await expect(viewer.locator('.route-bend, .cable-end')).toHaveCount(0);
    await viewer.locator('body').click({ position: { x: 10, y: 80 } });
    for (const key of ['Delete', 'Backspace', 'ControlOrMeta+z', 'ControlOrMeta+a', 'ControlOrMeta+v']) await viewer.keyboard.press(key);
    await expect(viewer).toHaveURL(url);
    await expect(viewer.locator('.node-header-label')).toHaveCount(2);
    await viewer.waitForTimeout(1400); // Covers the editor's autosave debounce.
    expect(writes).toEqual([]); expect(editorRequests).toEqual([]); expect(errors).toEqual([]);
    const viewerScriptBytes = await viewer.evaluate(scriptBytes);
    expect(viewerScriptBytes).toBeLessThan(editorScriptBytes);
    await info.attach('viewer-script-bytes', { body: JSON.stringify({ editorScriptBytes, viewerScriptBytes }), contentType: 'application/json' });
    expect((await (await request.get(`/api/projects/${id}`)).json()).revision).toBe(1);
    await page.getByRole('button', { name: 'Disable view link', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Create view link', exact: true })).toBeVisible();
    expect((await viewer.reload())!.status()).toBe(404);
    await page.getByRole('button', { name: 'Create view link', exact: true }).click();
    await expect(link).not.toHaveValue(url);
  } finally { await context.close(); }
});

test('sharing API enforces ownership and CSRF while view links show the published version only', async ({ request, playwright, csrf, createProject }) => {
  const id = await createProject(), endpoint = `/api/projects/${id}/share`;
  const headers = { Origin: 'https://localhost:4361', 'X-CSRF-Token': csrf };
  const anonymous = await playwright.request.newContext({ baseURL: 'https://localhost:4361', ignoreHTTPSErrors: true, storageState: { cookies: [], origins: [] } });
  const other = await playwright.request.newContext({ baseURL: 'https://localhost:4361', ignoreHTTPSErrors: true, storageState: '.test-auth/other.json' });
  try {
    expect((await anonymous.get(endpoint)).status()).toBe(401);
    expect((await anonymous.post(endpoint, { data: { automaticRouting: false } })).status()).toBe(401);
    expect((await request.post(endpoint, { data: { automaticRouting: false } })).status()).toBe(403);
    expect((await request.post(endpoint, { headers: { ...headers, Origin: 'https://untrusted.example' }, data: { automaticRouting: false } })).status()).toBe(403);
    expect((await request.post(endpoint, { headers, data: {} })).status()).toBe(400);
    const otherCsrf = (await (await other.get('/app/')).text()).match(/name="iko-csrf" content="([^"]+)"/)![1];
    const otherHeaders = { ...headers, 'X-CSRF-Token': otherCsrf };
    expect((await other.get(endpoint)).status()).toBe(404);
    expect((await other.post(endpoint, { headers: otherHeaders, data: { automaticRouting: false } })).status()).toBe(404);
    const share = await request.post(endpoint, { headers, data: { automaticRouting: false } });
    expect(share.status()).toBe(200);
    const { path } = await share.json();
    expect((await anonymous.get(path)).status()).toBe(200);
    expect((await anonymous.put(`/api/projects/${id}`, { data: { document: diagram(), revision: 1 } })).status()).toBe(401);
    expect((await other.delete(endpoint, { headers: otherHeaders })).status()).toBe(404);
    const updated = diagram(); updated.nodes[0].label = 'Latest saved device';
    expect((await request.put(`/api/projects/${id}`, { headers, data: { document: updated, revision: 1 } })).status()).toBe(200);
    // Readers see the published version until the owner publishes again.
    expect(await (await anonymous.get(path)).text()).not.toContain('Latest saved device');
    expect((await request.post(endpoint, { headers, data: { automaticRouting: false } })).status()).toBe(200);
    const html = await (await anonymous.get(path)).text();
    expect(html).toContain('Latest saved device');
    expect((await request.post(endpoint, { headers, data: { automaticRouting: false, routes: [{ id: 'x', points: [{ x: 0, y: 0 }] }] } })).status()).toBe(400);
    expect(html).not.toContain(csrf); expect(html).not.toContain('csrfToken');
    expect((await request.delete(endpoint, { headers })).status()).toBe(200);
    expect((await anonymous.get(path)).status()).toBe(404);
    expect((await anonymous.get('/view/invalid/')).status()).toBe(404);
  } finally { await anonymous.dispose(); await other.dispose(); }
});
