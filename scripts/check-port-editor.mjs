import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const { IKO_CHECK_EMAIL: email, IKO_CHECK_PASSWORD: password, IKO_CHECK_SCREENSHOTS: screenshots } = process.env;
assert(email && password, 'Set IKO_CHECK_EMAIL and IKO_CHECK_PASSWORD');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base = new URL(process.env.IKO_CHECK_URL ?? 'http://localhost:4321');
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
const page = await context.newPage(), errors = [];
page.on('pageerror', error => errors.push(error.message));
let projectId, csrf;
const section = (side, surface = page) => surface.locator(`[data-port-side="${side}"]`);
const cards = (side, surface = page) => section(side, surface).locator('[data-port-group]');
const names = (side, surface = page) => cards(side, surface).getByRole('textbox', { name: 'Port type', exact: true }).evaluateAll(inputs => inputs.map(input => input.value));
const saved = async () => (await context.request.get(new URL(`/api/projects/${projectId}`, base).href)).json();
const waitDocument = async check => {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await saved();
    if (check(result.document)) { await page.getByRole('status', { name: 'Project saved', exact: true }).waitFor(); return result.document; }
    await page.waitForTimeout(100);
  }
  assert.fail('Expected port changes did not persist');
};
const drag = async (card, side) => {
  const grip = card.locator('[draggable="true"]'), target = section(side);
  await grip.scrollIntoViewIfNeeded();
  const source = await grip.boundingBox(); assert(source);
  const x = source.x + source.width / 2, y = source.y + source.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + 12, y + 4, { steps: 3 });
  await target.scrollIntoViewIfNeeded();
  const bounds = await target.boundingBox(); assert(bounds);
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height - 4, { steps: 10 });
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height - 4); await page.mouse.up();
};
const moveMenu = async (card, destination, surface = page, touch = false) => {
  const type = await card.getByRole('textbox', { name: 'Port type', exact: true }).inputValue();
  const trigger = card.getByRole('button', { name: `Actions for ${type} group`, exact: true });
  await trigger[touch ? 'tap' : 'click']();
  await surface.getByRole('button', { name: `Move ${type} group to ${destination}`, exact: true })[touch ? 'tap' : 'click']();
  await surface.getByRole('dialog', { name: 'Group actions', exact: true }).waitFor({ state: 'hidden' });
};
const twoColumns = async (surface = page) => {
  assert.equal(await surface.locator('[data-port-side]').count(), 2, 'Editor must have exactly two columns');
  assert.equal(await surface.getByRole('heading', { name: 'Both', exact: true }).count(), 0);
  assert.equal(await surface.getByRole('combobox', { name: 'Direction', exact: true }).count(), 0, 'Direction chooser remains');
  assert.equal(await surface.getByRole('combobox', { name: 'Port side', exact: true }).count(), 0, 'Redundant face chooser remains');
  assert(await surface.locator('[data-port-group]').evaluateAll(rows => rows.every(row => row.querySelectorAll('button').length === 2)), 'Secondary buttons leaked outside the actions menu');
};
const fits = async (surface = page) => {
  assert(await surface.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Page overflows horizontally');
  assert(await surface.locator('[data-port-group]').evaluateAll(rows => rows.every(row => row.scrollWidth <= row.clientWidth + 1)), 'Port controls overflow');
};
const screenshot = async (name, surface = page) => { if (screenshots) await surface.screenshot({ path: join(screenshots, name) }); };
if (screenshots) await mkdir(screenshots, { recursive: true });

try {
  const login = await context.request.post(new URL('/login/', base).href, { headers: { Origin: base.origin }, form: { email, password, next: '/app/library/' } });
  assert(login.url().endsWith('/app/library/'), 'Login failed');
  await page.goto(new URL('/app/library/', base).href);
  await page.evaluate(() => {
    const presets = JSON.parse(localStorage.getItem('audiopatch-components') ?? '[]').filter(item => item.id !== 'legacy-switch-check');
    const group = type => ({ type, amount: 1, signalType: 'analog_audio' });
    localStorage.setItem('audiopatch-components', JSON.stringify([...presets.filter(item => item.id !== 'mixed-capability-check'), {
      id: 'mixed-capability-check', label: 'Mixed capability check', category: 'Custom', inputGroups: [group('MIC'), group('LINE')], outputGroups: [group('MAIN')],
      bidirectionalGroups: [{ type: 'ETH', amount: 1, signalType: 'ethernet', position: 'right' }],
    }, {
      id: 'legacy-switch-check', label: 'Legacy switch check', category: 'Infrastructure', layout: 'ethernet-switch',
      inputGroups: [{ type: 'POWER', amount: 1, signalType: 'power', position: 'bottom' }],
      outputGroups: [{ type: 'AUX', amount: 1, signalType: 'analog_audio', position: 'top' }],
      bidirectionalGroups: [{ type: 'ETH', amount: 1, signalType: 'ethernet', position: 'top' }],
    }]));
  });
  await page.reload();
  await page.getByRole('button', { name: 'Edit Mixed capability check', exact: true }).click();
  await moveMenu(cards('input').first(), 'Outputs');
  assert.deepEqual(await names('output'), ['MAIN', 'MIC', 'ETH']);
  await page.waitForFunction(() => document.activeElement?.matches('[data-port-side="output"] [data-port-group="1"] [data-port-control="grip"]'));
  await cards('output').last().locator('[data-port-control="grip"]').focus();
  await page.keyboard.press('ArrowUp');
  assert.deepEqual(await names('output'), ['MAIN', 'MIC', 'ETH'], 'Legacy mixed capability blocks were silently interleaved');
  assert(!(await page.locator('.port-group-status').textContent()).startsWith('Group moved'), 'Unsupported ordering falsely announced success');
  await moveMenu(cards('output').last(), 'Inputs');
  await moveMenu(cards('output').last(), 'Inputs');
  assert.deepEqual(await names('input'), ['LINE', 'MIC', 'ETH']);
  await page.waitForFunction(() => document.activeElement?.matches('[data-port-side="input"] [data-port-group="1"] [data-port-control="grip"]'));
  await page.keyboard.press('ArrowUp');
  assert.deepEqual(await names('input'), ['MIC', 'LINE', 'ETH']);
  await page.getByRole('button', { name: 'Save preset', exact: true }).click();
  const mixed = await page.evaluate(() => JSON.parse(localStorage.getItem('audiopatch-components')).find(item => item.id === 'mixed-capability-check'));
  assert.deepEqual(mixed.inputGroups.map(group => group.type), ['MIC', 'LINE']);
  assert.deepEqual(mixed.outputGroups.map(group => group.type), ['MAIN']);
  assert.equal(mixed.bidirectionalGroups[0].position, 'left');

  await page.getByRole('button', { name: 'Edit Legacy switch check', exact: true }).click();
  assert.deepEqual(await names('input'), ['AUX']); assert.deepEqual(await names('output'), ['POWER', 'ETH']);
  await moveMenu(cards('input').first(), 'Bottom');
  await moveMenu(cards('output').first(), 'Top');
  assert.deepEqual(await names('input'), ['POWER']); assert.deepEqual(await names('output'), ['AUX', 'ETH']);
  await page.getByRole('button', { name: 'Save preset', exact: true }).click();
  const legacyPreset = await page.evaluate(() => JSON.parse(localStorage.getItem('audiopatch-components')).find(item => item.id === 'legacy-switch-check'));
  assert.equal(legacyPreset.inputGroups[0].position, 'top'); assert.equal(legacyPreset.inputGroups[0].signalType, 'power');
  assert.equal(legacyPreset.outputGroups[0].position, 'bottom'); assert.equal(legacyPreset.outputGroups[0].signalType, 'analog_audio');

  await page.getByRole('button', { name: /New preset$/ }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Ordinary I/O check');
  await cards('input').getByRole('textbox', { name: 'Port type', exact: true }).fill('MIC');
  await cards('output').getByRole('textbox', { name: 'Port type', exact: true }).fill('MAIN');
  await twoColumns();
  const leftBounds = await section('input').boundingBox(), rightBounds = await section('output').boundingBox();
  assert(leftBounds && rightBounds && Math.abs(leftBounds.y - rightBounds.y) < 1 && rightBounds.x > leftBounds.x, 'Wide editor does not show two physical columns');
  await drag(cards('input').first(), 'output');
  assert.deepEqual(await names('output'), ['MAIN', 'MIC']);
  assert.equal(await cards('input').count(), 0);
  await moveMenu(cards('output').last(), 'Inputs');
  assert.deepEqual(await names('input'), ['MIC']);
  await page.waitForFunction(() => document.activeElement?.matches('[data-port-side="input"] [data-port-group="0"] [data-port-control="grip"]'));
  await cards('input').getByRole('button', { name: 'Actions for MIC group', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Group actions', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Group actions', exact: true }).waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Actions for MIC group');
  assert(await page.getByRole('dialog').isVisible(), 'Escape closed the outer preset dialog');
  await section('input').evaluate(element => {
    const dataTransfer = new DataTransfer(); dataTransfer.setData('text/plain', '0');
    element.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  });
  assert.deepEqual(await names('input'), ['MIC'], 'Foreign drag changed ports');
  await cards('input').getByRole('checkbox', { name: 'Bidirectional MIC group', exact: true }).check();
  await fits(); await screenshot('ordinary-library-desktop.png');
  await page.getByRole('button', { name: 'Save preset', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Edit Ordinary I/O check', exact: true }).click();
  assert.deepEqual(await names('input'), ['MIC']);
  assert(await cards('input').getByRole('checkbox', { name: 'Bidirectional MIC group', exact: true }).isChecked(), 'Bidirectional capability did not survive preset save/reload');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  await page.getByRole('button', { name: 'Edit Audio Patchbay 48pt', exact: true }).click();
  await twoColumns();
  await section('input').getByRole('heading', { name: 'Left', exact: true }).waitFor();
  await section('output').getByRole('heading', { name: 'Right', exact: true }).waitFor();
  assert.equal(await cards('input').getByRole('spinbutton', { name: 'Port amount', exact: true }).inputValue(), '48');
  assert.equal(await cards('output').getByRole('spinbutton', { name: 'Port amount', exact: true }).inputValue(), '48');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Room patch check');
  for (const [side, amount] of [['input', '3'], ['output', '2']]) {
    await cards(side).getByRole('textbox', { name: 'Port type', exact: true }).fill('XLR');
    await cards(side).getByRole('spinbutton', { name: 'Port amount', exact: true }).fill(amount);
  }
  await drag(cards('input').first(), 'output');
  assert.equal(await cards('input').count(), 0);
  assert.equal(await cards('output').count(), 2, 'Patch groups merged');
  await fits(); await screenshot('patch-library-desktop.png');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  const patchPreset = await page.evaluate(() => JSON.parse(localStorage.getItem('audiopatch-components')).find(item => item.label === 'Room patch check'));
  assert.equal(patchPreset.layout, 'patchbay');
  assert.equal(patchPreset.inputGroups.length, 0); assert.equal(patchPreset.outputGroups.length, 0);
  assert.deepEqual(patchPreset.bidirectionalGroups.map(group => [group.type, group.amount, group.position]), [['XLR', 2, 'right'], ['XLR', 3, 'right']]);
  await page.getByRole('button', { name: 'Edit Room patch check', exact: true }).click();
  await moveMenu(cards('output').last(), 'Left');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Edit Room patch check', exact: true }).click();
  assert.equal(await cards('input').count(), 0, 'Cancel saved the patch move');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await context.storageState() });
  const touchPage = await touchContext.newPage(); touchPage.on('pageerror', error => errors.push(error.message));
  await touchPage.goto(new URL('/app/library/', base).href);
  await touchPage.getByRole('button', { name: 'Edit Room patch check', exact: true }).tap();
  await moveMenu(cards('output', touchPage).last(), 'Left', touchPage, true);
  await touchPage.waitForFunction(() => document.activeElement?.matches('[data-port-side="input"] [data-port-control="grip"]'));
  assert.equal(await cards('input', touchPage).count(), 1);
  assert.equal(await cards('input', touchPage).getByRole('spinbutton', { name: 'Port amount', exact: true }).inputValue(), '3');
  await twoColumns(touchPage); await fits(touchPage); await screenshot('patch-library-mobile.png', touchPage);
  await cards('input', touchPage).getByRole('button', { name: 'Actions for XLR group', exact: true }).tap();
  await touchPage.getByRole('button', { name: 'Remove group', exact: true }).tap();
  await touchPage.waitForFunction(() => document.activeElement?.matches('[data-port-side="input"] header button'));
  assert.equal(await cards('input', touchPage).count(), 0);
  await touchPage.getByRole('button', { name: 'Cancel', exact: true }).tap(); await touchContext.close();

  await page.getByRole('button', { name: 'Edit Ethernet Switch 24-port', exact: true }).click();
  await twoColumns();
  await section('input').getByRole('heading', { name: 'Top', exact: true }).waitFor();
  await section('output').getByRole('heading', { name: 'Bottom', exact: true }).waitFor();
  assert.equal(await cards('output').getByRole('spinbutton', { name: 'Port amount', exact: true }).inputValue(), '24');
  await cards('output').first().getByRole('button', { name: 'Actions for ETH group', exact: true }).click();
  assert(await page.getByRole('button', { name: 'Move ETH group to Top', exact: true }).isDisabled());
  await page.keyboard.press('Escape');
  assert.equal(await cards('input').count(), 0); assert.equal(await cards('output').count(), 1);
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Switch faces check');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  const switchPreset = await page.evaluate(() => JSON.parse(localStorage.getItem('audiopatch-components')).find(item => item.label === 'Switch faces check'));
  assert.equal(switchPreset.layout, 'ethernet-switch');
  assert.equal(switchPreset.bidirectionalGroups[0].position, 'bottom');
  assert.equal(switchPreset.bidirectionalGroups[0].amount, 24);
  assert.equal(switchPreset.inputGroups.length + switchPreset.outputGroups.length, 0);

  await page.getByRole('button', { name: /New preset$/ }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Bidirectional patch check');
  await cards('input').getByRole('textbox', { name: 'Port type', exact: true }).fill('SDI A');
  await cards('output').getByRole('textbox', { name: 'Port type', exact: true }).fill('SDI B');
  await cards('input').getByRole('combobox', { name: 'Signal type', exact: true }).selectOption('sdi');
  await cards('output').getByRole('combobox', { name: 'Signal type', exact: true }).selectOption('sdi');
  await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption('Patch Bays');
  assert(await cards('input').getByRole('checkbox').isChecked(), 'New patch inputs should default to bidirectional');
  assert(await cards('output').getByRole('checkbox').isChecked(), 'New patch outputs should default to bidirectional');
  await cards('output').getByRole('checkbox').uncheck();
  await page.getByRole('button', { name: 'Save preset', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Edit Bidirectional patch check', exact: true }).click();
  assert(await cards('input').getByRole('checkbox').isChecked());
  assert(!(await cards('output').getByRole('checkbox').isChecked()), 'Patch preset restored bidirectionality after it was disabled');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  const dashboard = await context.request.get(new URL('/app/', base).href);
  csrf = (await dashboard.text()).match(/name="csrf" value="([^"]+)"/)?.[1]; assert(csrf);
  const created = await context.request.post(new URL('/app/', base).href, { headers: { Origin: base.origin }, form: { csrf, action: 'create', title: 'Patch columns check' } });
  projectId = new URL(created.url()).pathname.match(/^\/app\/([^/]+)\/$/)?.[1]; assert(projectId);
  const makeNode = (id, label, x, ports, layout) => ({ id, label, category: layout === 'patchbay' ? 'Patch Bays' : 'Custom', headerColor: '#334155', position: { x, y: 168 }, ports, ...(layout ? { layout } : {}) });
  const port = (id, label, side, signalType, position, groupId = id) => ({ id, label, side, signalType, aliases: [`Alias ${id}`], groupId, ...(position ? { position } : {}) });
  const activePorts = [port('free', 'AUX 7', 'input', 'sdi'), port('source', 'SDI OUT', 'output', 'sdi'), port('power-source', 'PSU OUT', 'output', 'power')];
  const patchPorts = [port('xlra', 'XLR 7', 'bidirectional', 'analog_audio', 'left'), port('etha', 'ETH 3', 'bidirectional', 'ethernet', 'left'), port('sdia', 'SDI 9', 'bidirectional', 'sdi', 'left'), port('xlrb', 'XLR 7', 'bidirectional', 'analog_audio', 'right'), port('ethb', 'ETH 3', 'bidirectional', 'ethernet', 'right'), port('sdib', 'SDI 9', 'bidirectional', 'sdi', 'right')];
  const legacyPorts = [port('legacy-aux', 'AUX', 'output', 'analog_audio', 'top'), port('legacy-eth', 'ETH', 'bidirectional', 'ethernet', 'top'), port('legacy-power', 'POWER', 'input', 'power', 'bottom')];
  const roomPorts = [port('room-left', 'ETH', 'bidirectional', 'ethernet', 'left'), port('room-right', 'ETH', 'bidirectional', 'ethernet', 'right')];
  const nodes = [makeNode('active', 'Active device', 48, activePorts), makeNode('patch', 'Mixed room patch', 384, patchPorts, 'patchbay'), makeNode('sink', 'Recorder', 768, [port('sink-in', 'SDI IN', 'input', 'sdi'), port('sink-patch', 'PATCH IN', 'input', 'sdi'), port('sink-audio', 'AUDIO IN', 'input', 'analog_audio')]),
    { ...makeNode('legacy-switch', 'Legacy switch', 384, legacyPorts, 'ethernet-switch'), position: { x: 384, y: 456 } },
    { ...makeNode('room', 'Room box', 48, roomPorts), position: { x: 48, y: 456 } },
    { ...makeNode('single-switch', 'Power only switch', 720, [port('lone-power', 'POWER', 'input', 'power', 'bottom')], 'ethernet-switch'), position: { x: 720, y: 456 } },
  ];
  const edges = [
    { id: 'direct', sourceNodeId: 'active', sourcePortId: 'source', targetNodeId: 'sink', targetPortId: 'sink-in', label: 'Direct circuit', waypoints: [{ x: 336, y: 120 }, { x: 696, y: 120 }] },
    { id: 'patch-in', sourceNodeId: 'active', sourcePortId: 'source', targetNodeId: 'patch', targetPortId: 'sdib', label: 'Into patch' },
    { id: 'patch-out', sourceNodeId: 'patch', sourcePortId: 'sdia', targetNodeId: 'sink', targetPortId: 'sink-patch', label: 'From patch' },
    { id: 'legacy-aux-wire', sourceNodeId: 'legacy-switch', sourcePortId: 'legacy-aux', targetNodeId: 'sink', targetPortId: 'sink-audio', label: 'Legacy audio' },
    { id: 'legacy-power-wire', sourceNodeId: 'active', sourcePortId: 'power-source', targetNodeId: 'legacy-switch', targetPortId: 'legacy-power', label: 'Legacy power' },
  ];
  assert.equal((await context.request.put(new URL(`/api/projects/${projectId}`, base).href, { headers: { Origin: base.origin, 'X-CSRF-Token': csrf }, data: { document: { nodes, edges, spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 } })).status(), 200);
  await page.goto(created.url());
  const singleSwitch = page.locator('[data-node-id="single-switch"]');
  await singleSwitch.locator('[data-port-id="lone-power"]').waitFor();
  const singleWidth = Number(await singleSwitch.locator('rect').first().getAttribute('width')), singleHeight = Number(await singleSwitch.locator('rect').first().getAttribute('height'));
  assert.equal(Number(await singleSwitch.locator('[data-port-id="lone-power"]').getAttribute('cx')), singleWidth / 2);
  assert.equal(Number(await singleSwitch.locator('[data-port-id="lone-power"]').getAttribute('cy')), singleHeight, 'Explicit switch layout lost its sole power-socket rail');
  await page.locator('[data-node-id="active"] .node-header-label').click(); await twoColumns();
  await drag(cards('input').first(), 'output');
  const activeMoved = await waitDocument(document => document.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'free').side === 'output');
  assert.deepEqual(activeMoved.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'free'), { ...activePorts[0], side: 'output' });
  assert.deepEqual(activeMoved.edges, edges);
  await page.keyboard.press('Control+z');
  await waitDocument(document => document.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'free').side === 'input');
  await page.keyboard.press('Control+Shift+z');
  await waitDocument(document => document.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'free').side === 'output');
  await page.locator('[data-node-id="active"] .node-header-label').click();
  await drag(cards('output').first(), 'input');
  const changed = await waitDocument(document => document.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'source').side === 'input');
  const changedEdges = edges.map(edge => edge.sourceNodeId === 'active' && edge.sourcePortId === 'source' ? {
    ...edge, sourceNodeId: edge.targetNodeId, sourcePortId: edge.targetPortId,
    targetNodeId: edge.sourceNodeId, targetPortId: edge.sourcePortId,
    ...(edge.waypoints ? { waypoints: [...edge.waypoints].reverse() } : {}),
  } : edge);
  assert.deepEqual(changed.edges, changedEdges, 'Cables did not reverse with the port direction');
  assert.deepEqual(changed.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'source'), { ...activePorts[1], side: 'input' });
  assert.equal(await page.getByText(/Disconnect .*before/i).count(), 0);
  await page.keyboard.press('Control+z');
  await waitDocument(document => document.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'source').side === 'output');
  assert.deepEqual((await saved()).document.edges, edges, 'Undo did not restore cable directions');
  await page.keyboard.press('Control+Shift+z');
  await waitDocument(document => document.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'source').side === 'input');
  assert.deepEqual((await saved()).document.edges, changedEdges, 'Redo did not reverse the cables');
  await page.reload();
  await page.locator('[data-node-id="active"] .node-header-label').click();
  const movedSource = cards('input').filter({ has: page.getByRole('button', { name: 'Actions for SDI OUT group', exact: true }) });
  await moveMenu(movedSource, 'Outputs');
  await waitDocument(document => document.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'source').side === 'output');
  assert.deepEqual((await saved()).document.edges, edges, 'Moving back did not restore the cable direction');
  await page.locator('[data-node-id="active"] .node-header-label').click();
  const sourceCard = cards('output').filter({ has: page.getByRole('button', { name: 'Actions for SDI OUT group', exact: true }) });
  await sourceCard.getByRole('checkbox', { name: 'Bidirectional SDI OUT group', exact: true }).check();
  const bidirectional = await waitDocument(document => document.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'source').side === 'bidirectional');
  assert.deepEqual(bidirectional.edges, edges);
  assert.deepEqual(bidirectional.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'source'), { ...activePorts[1], side: 'bidirectional', position: 'right' });
  await sourceCard.getByRole('checkbox', { name: 'Bidirectional SDI OUT group', exact: true }).uncheck();
  await waitDocument(document => document.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'source').side === 'output');
  await sourceCard.locator('[data-port-control="grip"]').focus();
  await page.keyboard.press('Control+z');
  await waitDocument(document => document.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'source').side === 'bidirectional');
  await page.keyboard.press('Control+Shift+z');
  await waitDocument(document => document.nodes.find(node => node.id === 'active').ports.find(port => port.id === 'source').side === 'output');
  assert.deepEqual((await saved()).document.edges, edges, 'Capability toggle or undo/redo disconnected cables');

  await page.locator('[data-node-id="sink"] .node-header-label').click();
  const sinkCard = cards('input').filter({ has: page.getByRole('button', { name: 'Actions for SDI IN group', exact: true }) });
  await moveMenu(sinkCard, 'Outputs');
  const inputSwapped = await waitDocument(document => document.nodes.find(node => node.id === 'sink').ports.find(port => port.id === 'sink-in').side === 'output');
  const swappedInputEdges = edges.map(edge => edge.id === 'direct' ? {
    ...edge, sourceNodeId: 'sink', sourcePortId: 'sink-in', targetNodeId: 'active', targetPortId: 'source', waypoints: [...edge.waypoints].reverse(),
  } : edge);
  assert.deepEqual(inputSwapped.edges, swappedInputEdges, 'Input-to-output change failed to reverse the cable and its manual pins');
  await page.reload();
  await page.locator('[data-node-id="sink"] .node-header-label').click();
  assert.deepEqual((await saved()).document.edges, swappedInputEdges, 'Cable direction or pins did not survive reload');
  await moveMenu(cards('output').first(), 'Inputs');
  await waitDocument(document => document.nodes.find(node => node.id === 'sink').ports.find(port => port.id === 'sink-in').side === 'input');
  assert.deepEqual((await saved()).document.edges, edges, 'Moving the input back did not restore the cable and its pins');

  await page.locator('[data-node-id="room"] .node-header-label').click();
  await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption('Patch Bays');
  const reclassified = await waitDocument(document => document.nodes.find(node => node.id === 'room').layout === 'patchbay');
  assert.deepEqual(reclassified.nodes.find(node => node.id === 'room').ports, roomPorts, 'Category reclassification rewrote socket capability');
  const roomGraphic = page.locator('[data-node-id="room"]'), roomWidth = Number(await roomGraphic.locator('.node-header').first().getAttribute('width'));
  const roomHeight = Number(await roomGraphic.locator('rect').first().getAttribute('height'));
  assert.equal(Number(await roomGraphic.locator('[data-port-id="room-left"]').getAttribute('cy')), roomHeight);
  assert.equal(Number(await roomGraphic.locator('[data-port-id="room-right"]').getAttribute('cy')), roomHeight, 'Ethernet patch sockets lost their bottom rail');
  assert.equal(Number(await roomGraphic.locator('[data-port-id="room-left"]').getAttribute('cx')) + Number(await roomGraphic.locator('[data-port-id="room-right"]').getAttribute('cx')), roomWidth);

  await page.locator('[data-node-id="legacy-switch"] .node-header-label').click();
  assert.deepEqual(await names('input'), ['AUX']); assert.deepEqual(await names('output'), ['ETH', 'POWER']);
  await moveMenu(cards('input').first(), 'Bottom');
  await waitDocument(document => document.nodes.find(node => node.id === 'legacy-switch').ports.find(port => port.id === 'legacy-aux').position === 'bottom');
  await moveMenu(cards('output').filter({ has: page.getByRole('button', { name: 'Actions for POWER group', exact: true }) }), 'Top');
  const legacyMoved = await waitDocument(document => document.nodes.find(node => node.id === 'legacy-switch').ports.find(port => port.id === 'legacy-power').position === 'top');
  for (const original of legacyPorts) assert.deepEqual(legacyMoved.nodes.find(node => node.id === 'legacy-switch').ports.find(port => port.id === original.id), { ...original, position: original.id === 'legacy-aux' ? 'bottom' : 'top' });
  assert.deepEqual(legacyMoved.edges, edges, 'Legacy switch face movement changed cable roles');

  await page.locator('[data-node-id="patch"] .node-header-label').click(); await twoColumns();
  await section('input').getByRole('heading', { name: 'Left', exact: true }).waitFor();
  assert.deepEqual(await names('input'), ['XLR', 'ETH', 'SDI']);
  await cards('input').first().getByRole('spinbutton', { name: 'Port amount', exact: true }).fill('2');
  const resized = await waitDocument(document => document.nodes.find(node => node.id === 'patch').ports.length === 7);
  for (const original of patchPorts.slice(1)) assert.deepEqual(resized.nodes.find(node => node.id === 'patch').ports.find(port => port.id === original.id), original, 'Editing one physical group changed a neighbor');
  assert(resized.nodes.find(node => node.id === 'patch').ports.filter(port => port.groupId === 'xlra').every(port => port.side === 'bidirectional' && port.position === 'left'));
  await cards('input').first().locator('[data-port-control="grip"]').focus();
  await page.keyboard.press('Control+z');
  await waitDocument(document => document.nodes.find(node => node.id === 'patch').ports.length === 6);
  await page.locator('[data-node-id="patch"] .node-header-label').click();
  const graphic = page.locator('[data-node-id="patch"]'), width = Number(await graphic.locator('.node-header').first().getAttribute('width'));
  const height = Number(await graphic.locator('rect').first().getAttribute('height'));
  assert.equal(Number(await graphic.locator('[data-port-id="etha"]').getAttribute('cy')), height);
  assert.equal(Number(await graphic.locator('[data-port-id="ethb"]').getAttribute('cy')), height, 'Passive Ethernet sockets must be on the bottom rail');
  assert.equal(Number(await graphic.locator('[data-port-id="etha"]').getAttribute('cx')) + Number(await graphic.locator('[data-port-id="ethb"]').getAttribute('cx')), width);
  await drag(cards('input').last(), 'output');
  const patchMoved = await waitDocument(document => document.nodes.find(node => node.id === 'patch').ports.find(port => port.id === 'sdia').position === 'right');
  for (const original of patchPorts) assert.deepEqual(patchMoved.nodes.find(node => node.id === 'patch').ports.find(port => port.id === original.id), original.id === 'sdia' ? { ...original, position: 'right' } : original);
  assert.deepEqual(patchMoved.edges, edges, 'Patch placement changed cable roles or identities');
  await fits(); await screenshot('patch-inspector-desktop.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await moveMenu(cards('output').last(), 'Left');
  await waitDocument(document => document.nodes.find(node => node.id === 'patch').ports.find(port => port.id === 'sdia').position === 'left');
  await twoColumns(); await fits(); await screenshot('patch-inspector-mobile.png');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.reload();
  await page.locator('[data-node-id="patch"] .node-header-label').click(); await section('input').waitFor();
  assert.deepEqual(await names('input'), ['XLR', 'ETH', 'SDI']);
  assert.deepEqual((await saved()).document.edges, edges);

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('tab', { name: 'Library', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search catalog', exact: true }).fill('Room patch check');
  await page.locator('.preset-add').filter({ hasText: 'Room patch check' }).click();
  const inserted = await waitDocument(document => document.nodes.some(node => node.label === 'Room patch check'));
  const room = inserted.nodes.find(node => node.label === 'Room patch check');
  assert.equal(room.layout, 'patchbay'); assert.equal(room.ports.length, 5);
  assert(room.ports.every(port => port.side === 'bidirectional' && port.position === 'right'), 'Patch preset insertion lost bidirectionality or face placement');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await page.locator(`[data-node-id="${room.id}"] .node-header-label`).first().click();
  await cards('output').first().waitFor();
  assert.equal(await cards('output').count(), 2, 'Identical patch groups merged during preset insertion');
  await page.getByRole('tab', { name: 'Library', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search catalog', exact: true }).fill('Switch faces check');
  await page.locator('.preset-add').filter({ hasText: 'Switch faces check' }).click();
  const switched = await waitDocument(document => document.nodes.some(node => node.label === 'Switch faces check'));
  const network = switched.nodes.find(node => node.label === 'Switch faces check');
  assert.equal(network.layout, 'ethernet-switch'); assert.equal(network.ports.length, 24);
  assert(network.ports.every(port => port.side === 'bidirectional' && port.position === 'bottom' && port.signalType === 'ethernet'));
  const switchGraphic = page.locator(`[data-node-id="${network.id}"]`);
  const switchHeight = Number(await switchGraphic.locator('rect').first().getAttribute('height'));
  assert(await switchGraphic.locator('[data-port-id]').evaluateAll((ports, height) => ports.every(port => Number(port.getAttribute('cy')) === height), switchHeight), 'Switch ports lost their bottom rail');
  await page.getByRole('textbox', { name: 'Search catalog', exact: true }).fill('Bidirectional patch check');
  await page.locator('.preset-add').filter({ hasText: 'Bidirectional patch check' }).click();
  const mixedPatch = await waitDocument(document => document.nodes.some(node => node.label === 'Bidirectional patch check'));
  const mixedPorts = mixedPatch.nodes.find(node => node.label === 'Bidirectional patch check').ports;
  assert.deepEqual(mixedPorts.map(port => [port.label, port.side, port.position, port.signalType]), [
    ['SDI B 1', 'output', 'right', 'sdi'], ['SDI A 1', 'bidirectional', 'left', 'sdi'],
  ], 'Patch insertion changed the chosen capabilities');
  assert.deepEqual(errors, [], 'Browser errors');
  console.log('Connected I/O direction changes, bidirectional checkboxes/save/reload/undo, patch faces/cables/metadata, Ethernet bottom rails, preset insertion, keyboard/touch menus/focus, and responsive layouts passed.');
} catch (error) {
  await screenshot('failure.png');
  throw error;
} finally {
  try {
    if (projectId && csrf) assert.equal((await context.request.delete(new URL(`/api/projects/${projectId}`, base).href, { headers: { Origin: base.origin, 'X-CSRF-Token': csrf } })).status(), 200);
    if (csrf) await context.request.post(new URL('/app/', base).href, { headers: { Origin: base.origin }, form: { csrf, action: 'logout' } });
  } finally { await browser.close(); }
}
