import { test, expect, diagram } from './fixtures';
import type { Page } from '@playwright/test';

async function touches(page: Page) {
  const client = await page.context().newCDPSession(page);
  return async (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', points: { id: number; x: number; y: number }[]) => {
    await client.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    await page.evaluate(() => new Promise(requestAnimationFrame));
  };
}

test('one-finger pan and pinch zoom preserve the diagram on a phone', async ({ page, createProject, request }) => {
  const id = await createProject(diagram(2, 1));
  await page.goto(`/app/${id}/`);
  if (await page.getByRole('button', { name: 'Hide sidebar' }).isVisible()) await page.getByRole('button', { name: 'Hide sidebar' }).tap();
  const scene = page.locator('[data-canvas-scene]');
  await expect(page.locator('.node-header-label').first()).toBeVisible();
  const initial = await scene.getAttribute('transform'), send = await touches(page);
  await send('touchStart', [{ id: 1, x: 180, y: 500 }]);
  await send('touchMove', [{ id: 1, x: 240, y: 460 }]);
  await send('touchEnd', []);
  await expect(scene).not.toHaveAttribute('transform', initial!);
  const beforePinch = await scene.getAttribute('transform');
  await send('touchStart', [{ id: 1, x: 140, y: 480 }]);
  await send('touchStart', [{ id: 1, x: 140, y: 480 }, { id: 2, x: 260, y: 480 }]);
  await send('touchMove', [{ id: 1, x: 100, y: 480 }, { id: 2, x: 300, y: 480 }]);
  await send('touchEnd', []);
  await expect(scene).not.toHaveAttribute('transform', beforePinch!);
  await expect(scene).not.toHaveAttribute('transform', /scale\(1\)/);
  await expect.poll(async () => (await (await request.get(`/api/projects/${id}`)).json()).document.nodes).toEqual(diagram(2, 1).nodes.map(node => ({ ...node, vlanIds: undefined })));
});

test('touch drag cancellation, pinch during a drag, undo and endpoint reconnection preserve topology', async ({ page, createProject, request }) => {
  const doc = diagram(2, 1); doc.nodes[1].position.x = 432;
  const id = await createProject(doc); await page.goto(`/app/${id}/`);
  const header = page.locator('[data-node-id="device-0"] .node-header').first();
  await expect(header).toBeVisible();
  const box = (await header.boundingBox())!, send = await touches(page);
  const start = { id: 1, x: box.x+20, y: box.y+12 }, moved = { ...start, x:start.x+24, y:start.y+24 };
  const node = page.locator('.device-layer > [data-node-id="device-0"]'), original = await node.getAttribute('transform');
  await send('touchStart',[start]); await send('touchMove',[moved]); await send('touchCancel',[]);
  await expect(node).toHaveAttribute('transform',original!);
  await send('touchStart',[start]); await send('touchMove',[moved]);
  await send('touchStart',[moved,{id:2,x:300,y:450}]);
  await send('touchMove',[{...moved,x:moved.x-10},{id:2,x:320,y:450}]); await send('touchEnd',[]);
  await expect(node).toHaveAttribute('transform',original!);
  await page.getByRole('button',{name:'100%',exact:true}).tap();
  await send('touchStart',[start]); await send('touchMove',[moved]); await send('touchEnd',[]);
  await expect(node).not.toHaveAttribute('transform',original!);
  await page.getByRole('button',{name:'Undo',exact:true}).tap(); await expect(node).toHaveAttribute('transform',original!);
  await send('touchStart',[{id:1,x:240,y:450}]); await send('touchMove',[{id:1,x:140,y:450}]); await send('touchEnd',[]);
  const source = (await page.locator('[data-node-id="device-0"] .connection-dot[data-port-id="out-0"]').boundingBox())!;
  const target = (await page.locator('[data-node-id="device-1"] .connection-dot[data-port-id="in-0"]').boundingBox())!;
  await page.touchscreen.tap((source.x+source.width/2+target.x+target.width/2)/2,source.y+source.height/2);
  const endpoint = page.getByRole('button',{name:/Reconnect target/}); await expect(endpoint).toBeVisible();
  const end = (await endpoint.boundingBox())!, drop = (await page.locator('[data-node-id="device-1"] .connection-dot[data-port-id="in-1"]').boundingBox())!;
  await send('touchStart',[{id:1,x:end.x+end.width/2,y:end.y+end.height/2}]);
  await send('touchMove',[{id:1,x:drop.x+drop.width/2,y:drop.y+drop.height/2}]); await send('touchEnd',[]);
  await expect.poll(async () => (await (await request.get(`/api/projects/${id}`)).json()).document.edges[0].targetPortId).toBe('in-1');
  const saved = (await (await request.get(`/api/projects/${id}`)).json()).document;
  expect(saved.edges[0].id).toBe(doc.edges[0].id); expect(saved.edges[0].sourcePortId).toBe('out-0');
});
