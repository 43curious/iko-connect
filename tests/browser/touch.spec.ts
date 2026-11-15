import { test, expect, diagram } from './fixtures';
import { readFile } from 'node:fs/promises';

test('tap connections, bend controls, save/reopen and full exports work on phones and tablets', async ({ page, createProject, request }) => {
  const doc = diagram(2); doc.nodes[1].position.x = 312;
  const id = await createProject(doc);
  await page.goto(`/app/${id}/`);
  await expect(page.getByRole('button', {name:'Show sidebar'})).toBeVisible();
  const source = page.locator('[data-node-id="device-0"] .connection-dot[data-port-id="out-0"]');
  const target = page.locator('[data-node-id="device-1"] .connection-dot[data-port-id="in-0"]');
  await source.tap(); await target.tap();
  await expect.poll(async () => (await (await request.get(`/api/projects/${id}`)).json()).document.edges.length).toBe(1);
  const a = (await source.boundingBox())!, b = (await target.boundingBox())!;
  await page.touchscreen.tap((a.x + a.width/2 + b.x + b.width/2)/2, a.y + a.height/2);
  await expect(page.getByLabel('Selected cable connection', {exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Add bend',exact:true}).tap();
  const panel = (await page.getByLabel('Selected cable connection',{exact:true}).boundingBox())!;
  const width = page.viewportSize()!.width;
  await page.touchscreen.tap(panel.x+panel.width+32 < width-16 ? panel.x+panel.width+32 : Math.min(288,width-24), 136);
  await expect(page.locator('.route-bend').first()).toBeVisible();
  await expect.poll(async () => (await (await request.get(`/api/projects/${id}`)).json()).document.edges[0].waypoints?.length ?? 0).toBeGreaterThan(0);
  const saved = (await (await request.get(`/api/projects/${id}`)).json()).document;
  await page.getByRole('button',{name:'Close connection details'}).tap();
  await page.getByRole('button',{name:'Show sidebar'}).tap(); await page.getByRole('tab',{name:'Export',exact:true}).tap();
  const pending = page.waitForEvent('download'); await page.getByRole('button',{name:'Download SVG'}).tap();
  const svg = await readFile((await (await pending).path())!, 'utf8');
  expect((svg.match(/class="node-header-label"/g) ?? []).length).toBe(2); expect(svg).not.toContain('route-edit-handles');
  await page.getByRole('button',{name:'Open file',exact:true}).tap();
  await page.locator('input[type="file"]').setInputFiles({name:'reopen.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({type:'iko-connect',version:1,readOnly:false,canvas:saved}))});
  await page.reload(); await expect(page.getByRole('button',{name:'Show sidebar'})).toBeVisible();
  expect((await (await request.get(`/api/projects/${id}`)).json()).document.edges).toEqual(saved.edges);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('touch group actions preserve connected patch sockets and manual bends', async ({ page, createProject, request }) => {
  const doc = diagram(2,1); doc.nodes[1].position.x = 432;
  doc.edges[0].waypoints = [{x:288,y:384},{x:384,y:384}];
  const id = await createProject(doc); await page.goto(`/app/${id}/`);
  await page.locator('[data-node-id="device-0"] .node-header').first().tap();
  await page.getByRole('button',{name:'Show sidebar'}).tap();
  await page.getByRole('checkbox',{name:'Bidirectional OUT group',exact:true}).tap();
  await page.getByRole('button',{name:'Actions for OUT group',exact:true}).tap();
  await page.getByRole('button',{name:'Move OUT group to Inputs',exact:true}).tap();
  await page.getByRole('button',{name:'Hide sidebar'}).tap();
  await expect.poll(async()=> {
    const saved = (await (await request.get(`/api/projects/${id}`)).json()).document;
    return saved.nodes[0].ports.find((port:{id:string})=>port.id==='out-0')?.position;
  }).toBe('left');
  const saved = (await (await request.get(`/api/projects/${id}`)).json()).document;
  expect(saved.nodes[0].ports.find((port:{id:string})=>port.id==='out-0').side).toBe('bidirectional');
  expect(saved.edges).toEqual(doc.edges);
  await page.reload(); await expect(page.locator('[data-node-id="device-0"] .connection-dot[data-port-id="out-0"]')).toBeVisible();
});

test('shared canvases remain read-only under touch and recovery forms fit a narrow viewport', async ({ page, createProject, request, csrf }) => {
  const id = await createProject(diagram(1));
  const share = await (await request.post(`/api/projects/${id}/share`, {headers:{Origin:'https://localhost:4361','X-CSRF-Token':csrf},data:{automaticRouting:false}})).json();
  const writes: string[] = [];
  page.on('request', req => { if (req.method() !== 'GET') writes.push(req.url()); });
  await page.goto(share.path); const header = page.locator('[data-node-id="device-0"] .node-header').first(); await header.tap(); await header.tap();
  await expect(page.getByLabel('Editor sidebar')).toHaveCount(0); await expect(page.locator('input, .route-bend, .cable-end')).toHaveCount(0);
  await page.getByRole('button',{name:'Zoom in',exact:true}).tap(); await page.getByRole('button',{name:'Fit',exact:true}).tap();
  expect(writes).toEqual([]);
  await page.goto('/forgot-password/');
  await page.getByLabel('Email address').fill(`touch-missing-${crypto.randomUUID()}@example.test`); await page.getByRole('button',{name:'Send reset link'}).tap();
  await expect(page.getByRole('status')).toContainText('If an account matches');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
