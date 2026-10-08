import { test, expect, diagram } from './fixtures';
const select = async (page: import('@playwright/test').Page) => { await page.locator('[data-node-id="device-0"] .node-header').click(); };
test('spaces survive numbered I/O renaming, save, and reload', async ({ page, createProject, request }) => {
  const id = await createProject(); await page.goto(`/app/${id}/`); await select(page);
  const field = page.getByRole('textbox', { name: 'Port type', exact: true }).first();
  await field.fill('SDI'); await field.press('End'); await field.press('Space'); await expect(field).toHaveValue('SDI ');
  await field.pressSequentially('IN'); await expect(field).toHaveValue('SDI IN'); await field.blur();
  await expect.poll(async () => (await (await request.get(`/api/projects/${id}`)).json()).document.nodes[0].ports[0].label).toBe('SDI IN 1');
  await page.reload(); await select(page); await expect(page.getByRole('textbox', {name:'Port type',exact:true}).first()).toHaveValue('SDI IN');
});
test('temporary 503 retries and saves latest edits', async ({ page, createProject, request }) => {
  const id = await createProject(); let attempts = 0;
  await page.route(`**/api/projects/${id}`, route => route.request().method() === 'PUT' && attempts++ === 0 ? route.fulfill({ status: 503, json: {error:'Temporary'} }) : route.continue());
  await page.goto(`/app/${id}/`); await select(page); await page.getByRole('textbox', {name:'Name',exact:true}).fill('Recovered'); await page.getByRole('textbox', {name:'Name',exact:true}).blur();
  await expect.poll(async () => (await (await request.get(`/api/projects/${id}`)).json()).document.nodes[0].label, {timeout:10_000}).toBe('Recovered'); expect(attempts).toBeGreaterThanOrEqual(2);
});
test('conflicts never overwrite the other tab; a copy preserves edits', async ({ page, createProject, request, csrf }) => {
  const id = await createProject(); await page.goto(`/app/${id}/`); await select(page);
  const other = diagram(); other.nodes[0].label = 'Other tab';
  expect((await request.put(`/api/projects/${id}`, {headers:{Origin:'https://localhost:4361','X-CSRF-Token':csrf},data:{document:other,revision:1}})).status()).toBe(200);
  await page.getByRole('textbox',{name:'Name',exact:true}).fill('My draft'); await page.getByRole('textbox',{name:'Name',exact:true}).blur();
  await expect(page.getByLabel('Save recovery')).toContainText(/another tab/i);
  await page.getByRole('button',{name:'Save a copy',exact:true}).click(); await expect(page).not.toHaveURL(new RegExp(`/app/${id}/`));
  expect((await (await request.get(`/api/projects/${id}`)).json()).document.nodes[0].label).toBe('Other tab');
  await expect(page.locator('.node-header-label')).toHaveText('My draft');
});
test('recovering a stale draft keeps its revision and reload explicitly discards it',async({page,createProject,request,csrf})=> {
  const id=await createProject();await page.goto(`/app/${id}/`);await select(page);
  const other=diagram();other.nodes[0].label='New server version';
  await request.put(`/api/projects/${id}`,{headers:{Origin:'https://localhost:4361','X-CSRF-Token':csrf},data:{document:other,revision:1}});
  await page.getByRole('textbox',{name:'Name',exact:true}).fill('Recover my draft');await page.getByRole('textbox',{name:'Name',exact:true}).blur();
  await expect(page.getByLabel('Save recovery')).toContainText(/another tab/i);
  page.on('dialog',dialog=>dialog.accept());await page.reload();
  await expect(page.locator('.node-header-label')).toHaveText('Recover my draft');
  expect(await page.evaluate(id=>JSON.parse(localStorage.getItem(`iko-connect-draft:${id}`)!).revision,id)).toBe(1);
  expect((await(await request.get(`/api/projects/${id}`)).json()).document.nodes[0].label).toBe('New server version');
  await page.getByRole('button',{name:'Reload server version'}).click();await expect(page.locator('.node-header-label')).toHaveText('New server version');
});
test('expired sessions and exhausted local storage expose downloadable recovery', async ({ page, createProject }) => {
  const id = await createProject();
  await page.addInitScript(() => { const original = Storage.prototype.setItem; Storage.prototype.setItem = function(key, value) { if (key.startsWith('iko-connect-draft:')) throw new DOMException('Full','QuotaExceededError'); return original.call(this,key,value); }; });
  await page.route(`**/api/projects/${id}`, route => route.request().method() === 'PUT' ? route.fulfill({status:401,json:{error:'Expired'}}) : route.continue());
  await page.goto(`/app/${id}/`); await select(page); await page.getByRole('textbox',{name:'Name',exact:true}).fill('Keep me'); await page.getByRole('textbox',{name:'Name',exact:true}).blur();
  await expect(page.getByLabel('Save recovery')).toContainText('session');
  await expect(page.getByLabel('Save recovery')).toContainText('draft storage is unavailable');
  await expect(page.getByRole('link',{name:'Sign in again'})).toBeVisible();
  const downloading = page.waitForEvent('download'); await page.getByRole('button',{name:'Download changes'}).click(); expect((await downloading).suggestedFilename()).toContain('unsaved');
});
test('offline edits and hidden active fields remain recoverable', async ({page,context,createProject,request})=> {
  const id=await createProject();await page.goto(`/app/${id}/`);await select(page);
  await context.setOffline(true);
  await page.getByRole('textbox',{name:'Name',exact:true}).fill('Offline active edit');
  // Keep the field focused: visibility must checkpoint an uncommitted transaction.
  await page.evaluate(()=> { Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange')); });
  await expect.poll(()=>page.evaluate(id=>JSON.parse(localStorage.getItem(`iko-connect-draft:${id}`)??'null')?.document.nodes[0].label,id)).toBe('Offline active edit');
  await expect(page.getByLabel('Save recovery')).toBeVisible();
  await context.setOffline(false); await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await expect.poll(async()=> (await(await request.get(`/api/projects/${id}`)).json()).document.nodes[0].label,{timeout:10_000}).toBe('Offline active edit');
});
test('API enforces account, CSRF and revision boundaries', async ({ request, csrf, createProject, playwright }) => {
  const id = await createProject(), anonymous = await playwright.request.newContext({baseURL:'https://localhost:4361',ignoreHTTPSErrors:true,storageState:{cookies:[],origins:[]}});
  expect((await anonymous.get(`/api/projects/${id}`)).status()).toBe(401); await anonymous.dispose();
  expect((await request.put(`/api/projects/${id}`, {data:{document:diagram(),revision:1}})).status()).toBe(403);
  expect((await request.put(`/api/projects/${id}`, {headers:{Origin:'https://untrusted.example','X-CSRF-Token':csrf},data:{document:diagram(),revision:1}})).status()).toBe(403);
  expect((await request.get('/api/health')).status()).toBe(200);
  const health=await request.get('/api/health');expect(health.headers()['x-request-id']).toMatch(/^[a-f0-9-]{36}$/);
  expect((await request.post('/api/client-events',{headers:{Origin:'https://localhost:4361','X-CSRF-Token':csrf},data:{event:'private-project-name'}})).status()).toBe(400);
});
