import {test,expect,diagram} from './fixtures';
import {readFile} from 'node:fs/promises';
test('large scenes cull offscreen nodes, retain crossing cables, and export everything',async({page,createProject})=> {
  const doc=diagram(100,0);doc.nodes[1].position={x:-1000,y:300};doc.nodes[2].position={x:3000,y:300};
  doc.edges=[{id:'crossing',sourceNodeId:'device-1',sourcePortId:'out-0',targetNodeId:'device-2',targetPortId:'in-0',waypoints:[{x:-900,y:-1000},{x:3000,y:-1000}]}];
  const id=await createProject(doc);await page.goto(`/app/${id}/`);
  await expect(page.locator('svg.canvas')).toBeVisible();
  await expect.poll(()=>page.locator('.device-layer [data-node-id]').count()).toBeLessThan(100);
  await expect(page.locator('.cable-layer [data-edge-id="crossing"]')).toHaveCount(1);
  await page.getByRole('tab',{name:'Export',exact:true}).click();
  const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download SVG'}).click();
  const download=await pending,text=await readFile((await download.path())!,'utf8');
  expect((text.match(/class="node-header-label"/g)??[]).length).toBe(100);expect(text).toContain('data-edge-id="crossing"');
  expect(text).toContain('viewBox=');await expect.poll(()=>page.locator('.device-layer [data-node-id]').count()).toBeLessThan(100);
  await page.getByRole('button',{name:'Fit',exact:true}).click();
  const world=await page.locator('[data-canvas-scene]').getAttribute('transform');expect(world).toMatch(/scale\(0\.2/);
});
