// Requires IKO_CHECK_EMAIL/PASSWORD and Playwright (or PLAYWRIGHT_MODULE). Leaves its test project for inspection.
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
const { IKO_CHECK_EMAIL: email, IKO_CHECK_PASSWORD: password } = process.env;
assert(email && password, 'Set IKO_CHECK_EMAIL and IKO_CHECK_PASSWORD for a disposable test account');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = new URL(process.env.IKO_CHECK_URL ?? 'http://localhost:4321');
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const page = await context.newPage(), errors = [];
page.on('pageerror', error => errors.push(error.message));
await context.addInitScript(() => localStorage.setItem('iko-connect-automatic-routing', 'false'));
const cases = [
  ['xlr', 'analog_audio', 'XLR OUT', 'MIC IN'],
  ['rca', 'analog_audio', 'RCA OUT', 'LINE IN'],
  ['sdi', 'sdi', 'SDI OUT', 'SDI IN'],
  ['hdmi', 'hdmi', 'HDMI OUT', 'HDMI IN'],
  ['dante', 'dante', 'DANTE OUT', 'DANTE IN'],
  ['ndi', 'dante', 'NDI OUT', 'NDI IN'],
  ['target-xlr', 'digital_audio', 'AES OUT', 'xlr IN'],
  ['usb', 'usb', 'MYXLRPORT', 'USB IN'],
  ['power', 'power', 'XLR POWER', '24V IN'],
];
const nodes = ['source', 'target'].map((id, end) => ({
  id, label: `XLR SDI ${id}`, category: 'Custom', headerColor: '#334155', position: { x: end * 800, y: 100 },
  ports: cases.map(([key, signalType, sourceLabel, targetLabel]) => ({ id: `${id}-${key}`, label: end ? targetLabel : sourceLabel, signalType, side: end ? 'input' : 'output', aliases: key === 'rca' ? ['XLR SDI alias'] : [] })),
}));
const edges = cases.map(([id]) => ({ id, label: id === 'rca' ? 'XLR cable label' : id, sourceNodeId: 'source', sourcePortId: `source-${id}`, targetNodeId: 'target', targetPortId: `target-${id}` }));
const document = { nodes, edges, spaces: [], vlans: [], viewport: { x: 120, y: 50, zoom: 0.75 } };
const filter = page.getByRole('combobox', { name: 'Highlight cable type', exact: true });
const optionFor = label => filter.locator('option').filter({ hasText: new RegExp(label.source.replace(/^\^/, '^(?:\\(\\d+\\)\\s*)?'), label.flags) });
const choose = async label => {
  const option = optionFor(label);
  assert.equal(await option.count(), 1, `Ambiguous option ${label}`);
  await filter.selectOption(await option.getAttribute('value'));
};
const visuals = () => page.locator('.cable-layer > .edge').evaluateAll(groups => groups.map(group => {
  const ink = group.querySelector('path[stroke-opacity]') ?? group.querySelector('circle');
  const alpha = element => {
    let result = Number(getComputedStyle(element).opacity);
    for (let parent = element.parentElement; parent instanceof SVGElement; parent = parent.parentElement) result *= Number(getComputedStyle(parent).opacity);
    return result;
  };
  return { id: group.dataset.edgeId, selected: group.getAttribute('aria-pressed') === 'true', dimmed: ink && alpha(ink) * Number(getComputedStyle(ink).strokeOpacity) < 0.5,
    labelAlpha: group.querySelector('text') ? alpha(group.querySelector('text')) : null,
    paths: [...group.querySelectorAll('path')].map(path => path.getAttribute('d')) };
}));
const expectMatches = async ids => {
  let actual;
  for (let attempt = 0; attempt < 40; attempt++) {
    actual = await visuals();
    if (JSON.stringify(actual.filter(edge => !edge.dimmed).map(edge => edge.id).sort()) === JSON.stringify([...ids].sort())) break;
    await page.waitForTimeout(50);
  }
  assert.equal(actual.length, edges.length, 'Filtering removed cables');
  assert.deepEqual(actual.filter(edge => !edge.dimmed).map(edge => edge.id).sort(), [...ids].sort());
  for (const edge of actual) if (edge.labelAlpha !== null) assert.equal(edge.labelAlpha < 0.5, !ids.includes(edge.id), `Label did not follow highlight for ${edge.id}`);
};
const screenshot = async name => {
  if (!process.env.IKO_CHECK_SCREENSHOTS) return;
  await mkdir(process.env.IKO_CHECK_SCREENSHOTS, { recursive: true });
  await page.screenshot({ path: `${process.env.IKO_CHECK_SCREENSHOTS}/${name}.png` });
};
try {
  const login = await context.request.post(new URL('/login/', base).href, { headers: { Origin: base.origin }, form: { email, password, next: '/app/' } });
  assert(login.url().endsWith('/app/'), 'Login failed');
  const csrf = (await login.text()).match(/name="csrf" value="([^"]+)"/)?.[1]; assert(csrf);
  const created = await context.request.post(new URL('/app/', base).href, { headers: { Origin: base.origin }, form: { csrf, action: 'create', title: 'Cable highlight check' } });
  const projectId = new URL(created.url()).pathname.match(/^\/app\/([^/]+)\/$/)?.[1]; assert(projectId);
  const projectUrl = new URL(`/api/projects/${projectId}`, base).href;
  assert.equal((await context.request.put(projectUrl, { headers: { Origin: base.origin, 'X-CSRF-Token': csrf }, data: { document, revision: 1 } })).status(), 200);
  await page.goto(created.url()); await filter.waitFor();
  await page.getByRole('button', { name: 'Hide sidebar', exact: true }).click();
  await page.getByRole('button', { name: 'Show sidebar', exact: true }).waitFor();
  const before = await (await context.request.get(projectUrl)).json();
  const pathsBefore = (await visuals()).map(({ id, paths }) => ({ id, paths }));
  await expectMatches(edges.map(edge => edge.id));
  await choose(/^Audio\b/); await expectMatches(['xlr', 'rca', 'dante', 'target-xlr']);
  await choose(/^Video\b/); await expectMatches(['sdi', 'hdmi', 'ndi']);
  await choose(/^SDI\b/); await expectMatches(['sdi']);
  await choose(/^Dante \/ NDI\b/); await expectMatches(['dante', 'ndi']);
  await choose(/^XLR\b/); await expectMatches(['xlr', 'target-xlr', 'power']);
  await screenshot('xlr-desktop');
  await choose(/^Fiber\b/); await expectMatches([]);
  await choose(/^SDI\b/);
  const dimmedCable = page.locator('.cable-layer [data-edge-id="rca"]');
  await dimmedCable.focus(); await page.keyboard.press('Enter');
  assert.equal(await dimmedCable.getAttribute('aria-pressed'), 'true', 'Faded cable cannot be selected');
  await expectMatches(['sdi']);
  await page.getByRole('button', { name: 'Close connection details', exact: true }).click();
  const hit = await dimmedCable.locator('path').first().evaluate(path => {
    const point = path.getPointAtLength(path.getTotalLength() / 2);
    const screen = new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM());
    return { x: screen.x, y: screen.y };
  });
  await page.mouse.click(hit.x, hit.y);
  assert.equal(await dimmedCable.getAttribute('aria-pressed'), 'true', 'Faded cable cannot be selected by pointer');
  await expectMatches(['sdi']);
  await choose(/^All cables\b/); await expectMatches(['rca']);
  await choose(/^Video\b/); await expectMatches(['sdi', 'hdmi', 'ndi']);
  assert.equal(await dimmedCable.getAttribute('aria-pressed'), 'true', 'Highlighting cleared selection');
  assert.deepEqual((await visuals()).map(({ id, paths }) => ({ id, paths })), pathsBefore, 'Highlighting changed cable routes');
  assert.deepEqual(await (await context.request.get(projectUrl)).json(), before, 'Highlighting wrote project data');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(await page.locator('.cable-layer > .edge').count(), edges.length, 'Highlighting created graph history');
  assert.equal(await filter.inputValue(), await optionFor(/^Video\b/).getAttribute('value'));
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await filter.focus(); await page.keyboard.press('Space'); await page.keyboard.type('Audio'); await page.keyboard.press('Enter');
    await expectMatches(['xlr', 'rca', 'dante', 'target-xlr']);
    const controlBox = await filter.boundingBox(), detailsBox = await page.getByRole('complementary', { name: 'Selected cable connection', exact: true }).boundingBox();
    assert(controlBox && detailsBox);
    assert(controlBox.x >= 0 && controlBox.x + controlBox.width <= width, 'Mobile filter overflow');
    assert(detailsBox.y + detailsBox.height <= controlBox.y, 'Selected cable panel occludes mobile filter');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Mobile horizontal overflow');
    await choose(/^XLR\b/); await expectMatches(['xlr', 'target-xlr', 'power']);
    await screenshot(`xlr-mobile-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Show sidebar', exact: true }).click();
  await page.getByRole('tab', { name: 'Export', exact: true }).click();
  const download = async button => {
    const pending = page.waitForEvent('download'); await page.getByRole('button', { name: button, exact: true }).click();
    return readFile(await (await pending).path(), 'utf8');
  };
  assert.deepEqual(JSON.parse(await download('Download editable JSON')).canvas.edges, edges, 'JSON export lost filtered cables');
  const csv = await download('Download CSV');
  assert.equal(csv.trim().split('\n').length, edges.length + 1, 'CSV export lost filtered cables');
  const svg = await download('Download SVG');
  assert(svg.includes('data-edge-id="sdi"') && svg.includes('data-edge-id="rca"'), 'SVG removed nonmatches');
  await page.reload(); await filter.waitFor();
  assert.equal(await filter.inputValue(), '', 'Highlighting persisted across reload');
  await expectMatches(edges.map(edge => edge.id));
  await page.getByRole('tab', { name: 'Export', exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: 'highlight-view.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ type: 'iko-connect', version: 1, readOnly: true, canvas: document })) });
  await page.getByText('Read-only view', { exact: true }).waitFor();
  await choose(/^SDI\b/); await expectMatches(['sdi']);
  assert.equal(await page.getByRole('button', { name: 'Hide sidebar', exact: true }).count(), 0, 'Viewer exposed editing sidebar');
  assert.equal(await page.locator('.cable-end').count(), 0, 'Viewer exposed editing handles');
  assert.equal(await page.evaluate(() => performance.getEntriesByName('iko-connect:cable-routing').length), 0, 'Highlighting triggered automatic routing');
  await page.reload(); await filter.waitFor();
  const blockerPosition = await page.locator('.device-layer [data-node-id="source"]').evaluate(group => {
    const box = group.querySelector('rect').getBBox();
    return { x: box.width - 20, y: 80 };
  });
  const blocker = { id: 'blocker', label: 'Routing collision check', category: 'Custom', headerColor: '#334155', position: blockerPosition,
    ports: Array.from({ length: 40 }, (_, i) => ({ id: `block-${i}`, label: `LINE ${i + 1}`, side: 'input', signalType: 'analog_audio' })) };
  await page.getByRole('tab', { name: 'Export', exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: 'blocked-view.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ type: 'iko-connect', version: 1, readOnly: true, canvas: { ...document, nodes: [...nodes, blocker] } })) });
  await page.getByText('Read-only view', { exact: true }).waitFor();
  await page.getByRole('switch', { name: 'Automatic routing', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.edge-unroutable').length === 9);
  const routingBefore = await page.evaluate(() => performance.getEntriesByName('iko-connect:cable-routing').map(entry => entry.startTime));
  await choose(/^XLR\b/); await expectMatches(['xlr', 'target-xlr', 'power']);
  assert.equal(await page.locator('.edge-unroutable title').filter({ hasText: 'Cable cannot be routed without a collision' }).count(), edges.length, 'Filtering removed routing warnings');
  assert.deepEqual(await page.evaluate(() => performance.getEntriesByName('iko-connect:cable-routing').map(entry => entry.startTime)), routingBefore, 'Highlighting reran automatic routing');
  assert.deepEqual(errors, []);
  console.log(`PASS. Audio/video families, exact SDI/Dante metadata, labelled XLR at both ends, false positives, zero matches, selection precedence, faded-cable keyboard/pointer access, unroutable markers/warnings, unchanged routes/history/project, mobile 390/360 clearance, keyboard selection, full JSON/CSV/SVG, reload and read-only filtering. Test project ${projectId} retained.`);
} finally { await browser.close(); }
