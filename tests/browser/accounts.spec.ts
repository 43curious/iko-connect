import { test, expect, diagram } from './fixtures';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

test('proxy IP throttling survives spoofed forwarded-for headers and separates real clients', async ({ playwright }) => {
  const api = await playwright.request.newContext({baseURL:'https://localhost:4361',ignoreHTTPSErrors:true,storageState:{cookies:[],origins:[]}});
  try {
    const suffix = Math.floor(Math.random()*200)+1, ip = `192.0.2.${suffix}`;
    const headers = {Origin:'https://localhost:4361','X-Real-IP':ip};
    const form = {email:`missing-${crypto.randomUUID()}@example.test`};
    for (let i=0;i<10;i++) expect((await api.post('/forgot-password/',{headers,form})).status()).toBe(200);
    const limited = await api.post('/forgot-password/',{headers:{...headers,'X-Forwarded-For':'198.51.100.9'},form});
    expect(limited.status()).toBe(429); expect(Number(limited.headers()['retry-after'])).toBeGreaterThan(0);
    expect((await api.post('/forgot-password/',{headers:{...headers,'X-Real-IP':`198.51.100.${suffix}`},form})).status()).toBe(200);
  } finally { await api.dispose(); }
});

test('recover, change password, revoke devices and delete all account data through the UI', async ({ browser, request }) => {
  const environment = JSON.parse(await readFile('.test-auth/server.json', 'utf8')) as { databasePath: string; mailDirectory: string };
  // Each lifecycle scenario gets an independent throttling window in the disposable database.
  const database = new DatabaseSync(environment.databasePath);
  database.exec('DELETE FROM auth_attempts');
  database.close();
  const context = await browser.newContext({ baseURL: 'https://localhost:4361', ignoreHTTPSErrors: true, storageState: { cookies: [], origins: [] } });
  const anonymous = await browser.newContext({ baseURL: 'https://localhost:4361', ignoreHTTPSErrors: true, storageState: { cookies: [], origins: [] } });
  const email = `${crypto.randomUUID()}@example.test`, password = 'Original-test-password-123', replacement = 'Recovered-test-password-456', changed = 'Changed-test-password-789';
  try {
    await context.request.post('/register/', { headers: { Origin: 'https://localhost:4361' }, form: { email, displayName: 'Lifecycle test', password, confirmation: password } });
    const csrf = (await (await context.request.get('/app/')).text()).match(/name="iko-csrf" content="([^"]+)"/)![1];
    const headers = { Origin: 'https://localhost:4361', 'X-CSRF-Token': csrf };
    const project = await (await context.request.post('/api/projects', { headers, data: { title: 'Account project', document: diagram() } })).json();
    const share = await (await context.request.post(`/api/projects/${project.id}/share`, { headers, data: { automaticRouting: false } })).json();
    expect((await context.request.put('/api/library', {headers,data:{revision:0,library:{presets:[],hidden:[],categories:{sections:[],assignments:{},categoryOrder:[],deletedCategories:[]}}}})).status()).toBe(200);
    expect((await anonymous.request.post('/forgot-password/', { headers: { Origin: 'https://untrusted.example' }, form: { email } })).status()).toBe(403);
    const unknown = await anonymous.request.post('/forgot-password/', { headers: { Origin: 'https://localhost:4361' }, form: { email: `missing-${email}` } });
    const page = await anonymous.newPage(); await page.goto('/login/'); await page.getByRole('link', { name: 'Forgot your password?' }).click();
    await page.getByLabel('Email address').fill(email); await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByRole('status')).toContainText('If an account matches');
    expect(await unknown.text()).toContain('If an account matches');
    const hash = createHash('sha256').update(email).digest('hex');
    let mail = '';
    await expect.poll(async () => {
      const files = (await readdir(environment.mailDirectory)).filter(file => file.startsWith(hash));
      for (const file of files) {
        const raw = await readFile(`${environment.mailDirectory}/${file}`, 'utf8');
        if (raw.includes('Subject: Reset your')) { mail = raw; return true; }
      }
      return false;
    }).toBe(true);
    const body = Buffer.from(mail.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\s/g, ''), 'base64').toString();
    const resetUrl = body.match(/https:\/\/localhost:4361\/reset-password\/[A-Za-z0-9_-]{43}\//)![0];
    const response = (await page.goto(resetUrl))!;
    expect(response.headers()['cache-control']).toBe('no-store'); expect(response.headers()['referrer-policy']).toBe('no-referrer');
    await page.getByLabel('New password', { exact: true }).fill(replacement); await page.getByLabel('Confirm new password', { exact: true }).fill(replacement);
    await page.getByRole('button', { name: 'Update password' }).click(); await expect(page.getByRole('status')).toContainText('All devices');
    expect((await context.request.get(`/api/projects/${project.id}`)).status()).toBe(401);
    await page.goto(resetUrl); await expect(page.getByRole('alert')).toContainText('invalid or expired');
    await page.goto('/login/'); await page.getByLabel('Email address').fill(email); await page.getByLabel('Password', {exact:true}).fill(password);
    await page.getByRole('button', {name:'Sign in',exact:true}).click(); await expect(page.getByRole('alert')).toContainText('incorrect');
    await page.getByLabel('Password', {exact:true}).fill(replacement); await page.getByRole('button', {name:'Sign in',exact:true}).click();
    await page.getByRole('link', {name:'Account',exact:true}).click();
    const passwordPanel = page.getByRole('region', {name:'Change password',exact:true});
    await passwordPanel.getByLabel('Current password').fill(replacement); await passwordPanel.getByLabel('New password',{exact:true}).fill(changed); await passwordPanel.getByLabel('Confirm new password',{exact:true}).fill(changed);
    await passwordPanel.getByRole('button',{name:'Change password',exact:true}).click(); await expect(page).toHaveURL(/password-changed/);
    const login = async () => { await page.getByLabel('Email address').fill(email); await page.getByLabel('Password',{exact:true}).fill(changed); await page.getByRole('button',{name:'Sign in',exact:true}).click(); };
    await login(); await page.getByRole('link',{name:'Account',exact:true}).click();
    const devices = page.getByRole('region',{name:'Signed-in devices'});
    await devices.getByLabel('Current password').fill(changed); await devices.getByRole('button',{name:'Sign out all devices'}).click(); await expect(page).toHaveURL(/signed-out/);
    await login();
    const editor = await anonymous.newPage(); await editor.goto(`/app/${project.id}/`); await expect(editor.locator('[data-node-id="device-0"] .node-header-label')).toBeVisible();
    await editor.evaluate(id => { localStorage.setItem(`iko-connect-draft:${id}`, 'private'); localStorage.setItem('audiopatch-components:other', 'keep'); }, project.id);
    await page.goto('/app/account/');
    const accountCsrf = (await page.locator('meta[name="iko-csrf"]').getAttribute('content'))!;
    const accountForm = { csrf: accountCsrf, action: 'delete-account', currentPassword: changed, confirmation: 'DELETE' };
    expect((await anonymous.request.post('/app/account/',{headers:{Origin:'https://localhost:4361'},form:{...accountForm,csrf:'invalid'}})).status()).toBe(403);
    expect((await anonymous.request.post('/app/account/',{headers:{Origin:'https://localhost:4361'},form:{...accountForm,currentPassword:'wrong'}})).status()).toBe(400);
    expect((await anonymous.request.post('/app/account/',{headers:{Origin:'https://localhost:4361'},form:{...accountForm,confirmation:'wrong'}})).status()).toBe(400);
    expect((await anonymous.request.get(`/api/projects/${project.id}`)).status()).toBe(200);
    const deletion = page.getByRole('region',{name:'Delete account',exact:true});
    await deletion.getByLabel('Current password').fill(changed); await deletion.getByLabel('Type DELETE to confirm').fill('DELETE'); await deletion.getByRole('button',{name:'Delete my account'}).click();
    await expect(page.getByRole('heading',{name:'Account deleted'})).toBeVisible();
    await expect(editor).toHaveURL(/deleted=1/);
    expect(await page.evaluate(id=>localStorage.getItem(`iko-connect-draft:${id}`),project.id)).toBeNull();
    expect(await page.evaluate(()=>localStorage.getItem('audiopatch-components:other'))).toBe('keep');
    expect((await anonymous.request.get(share.path)).status()).toBe(404);
    expect((await anonymous.request.get('/api/library')).status()).toBe(401);
    expect((await request.get('/app/')).status()).toBe(200);
  } finally { await context.close(); await anonymous.close(); }
});
