import {test,expect} from './fixtures';
import { readFileSync } from 'node:fs';
test('presets persist across browsers and legacy data requires explicit import',async({page,context,browser,csrf,request})=> {
  await page.addInitScript(()=> {localStorage.setItem('audiopatch-components',JSON.stringify([{id:'legacy-patch',label:'Legacy Patch',category:'Custom',inputGroups:[],outputGroups:[],bidirectionalGroups:[{type:'SDI',amount:2,signalType:'sdi',position:'left'}]}]));});
  await page.goto('/app/library/');await expect(page.getByRole('button',{name:'Import browser library'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Edit Legacy Patch',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Import browser library'}).click();await expect(page.getByRole('button',{name:'Edit Legacy Patch',exact:true})).toBeVisible();
  await expect.poll(async()=> (await(await request.get('/api/library')).json()).library.presets.some((item:{id:string})=>item.id==='legacy-patch')).toBe(true);
  const clean=await browser.newContext({storageState:await context.storageState(),baseURL:'https://localhost:4361',ignoreHTTPSErrors:true});
  await clean.clearCookies();await clean.addCookies((await context.storageState()).cookies);
  // Clear browser library keys but keep authentication, emulating another browser.
  const otherPage=await clean.newPage();await otherPage.addInitScript(()=>localStorage.clear());await otherPage.goto('/app/library/');
  await expect(otherPage.getByRole('button',{name:'Edit Legacy Patch',exact:true})).toBeVisible();
  const download=otherPage.waitForEvent('download');await otherPage.getByRole('button',{name:'Export library',exact:true}).click();expect((await download).suggestedFilename()).toBe('iko-component-library.json');
  await clean.close();
  // A second account sharing this browser's local storage must not see or adopt the private preset.
  const shared=await context.storageState(),otherAuth=JSON.parse(readFileSync('.test-auth/other.json','utf8'));
  const otherAccount=await browser.newContext({storageState:{cookies:otherAuth.cookies,origins:shared.origins},baseURL:'https://localhost:4361',ignoreHTTPSErrors:true});
  const privatePage=await otherAccount.newPage();await privatePage.goto('/app/library/');
  await expect(privatePage.getByText('Library saved to your account.',{exact:true})).toBeVisible();
  await expect(privatePage.getByRole('button',{name:'Edit Legacy Patch',exact:true})).toHaveCount(0);
  await expect(privatePage.getByRole('button',{name:'Import browser library'})).toHaveCount(0);await otherAccount.close();
  const existing=await(await request.get('/api/library')).json();
  await request.put('/api/library',{headers:{Origin:'https://localhost:4361','X-CSRF-Token':csrf},data:{library:{...existing.library,presets:existing.library.presets.filter((item:{id:string})=>item.id!=='legacy-patch')},revision:existing.revision}});
});
test('library API rejects missing CSRF and stale revisions',async({request,csrf})=> {
  const current=await(await request.get('/api/library')).json();
  expect((await request.put('/api/library',{data:current})).status()).toBe(403);
  const headers={Origin:'https://localhost:4361','X-CSRF-Token':csrf};
  expect((await request.put('/api/library',{headers,data:current})).status()).toBe(200);
  expect((await request.put('/api/library',{headers,data:current})).status()).toBe(409);
});
test('discarding a conflicting library draft does not recreate it during reload',async({page,request,csrf})=> {
  await page.goto('/app/library/');await expect(page.getByText('Library saved to your account.',{exact:true})).toBeVisible();
  const current=await(await request.get('/api/library')).json();
  await request.put('/api/library',{headers:{Origin:'https://localhost:4361','X-CSRF-Token':csrf},data:{library:current.library,revision:current.revision}});
  await page.getByRole('button',{name:'New preset',exact:true}).click();
  await page.getByRole('textbox',{name:'Name',exact:true}).fill('Discard this draft');
  await page.getByRole('button',{name:'Save preset',exact:true}).click();
  await expect(page.getByText(/Library changed in another browser/)).toBeVisible();
  page.on('dialog',dialog=>dialog.accept());await page.getByRole('button',{name:'Reload library',exact:true}).click();
  await expect(page.getByText('Library saved to your account.',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Edit Discard this draft',exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('iko-library-draft:')))).toEqual([]);
});
