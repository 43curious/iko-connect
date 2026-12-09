import { test, expect, diagram } from './fixtures';
test('large canvas interaction baseline', async ({ page, createProject, request, csrf }, info) => {
  test.skip(!process.env.IKO_PERF || info.project.name !== 'chromium', 'Run npm run benchmark:canvas');
  test.setTimeout(120_000);
  const document = diagram(500,2000);
  // Four independent circuits per device, plus a free socket for reconnection.
  for(const node of document.nodes) node.ports=(['input','output'] as const).flatMap(side=>Array.from({length:5},(_,p)=>({id:`${side==='input'?'in':'out'}-${p}`,groupId:`${side}s`,label:`${side==='input'?'IN':'OUT'} ${p+1}`,side,signalType:'sdi' as const})));
  document.edges.forEach((edge,i)=> {edge.sourcePortId=`out-${Math.floor(i/500)}`;edge.targetPortId=`in-${Math.floor(i/500)}`;});
  const bytes=Buffer.byteLength(JSON.stringify(document));
  expect(bytes).toBeLessThan(2*1024*1024);
  const id = await createProject(document), started = performance.now();
  await page.goto(`/app/${id}/`); await expect(page.locator('.device-layer [data-node-id]').first()).toBeVisible();
  const loadMs = performance.now()-started;
  const metrics = await page.context().newCDPSession(page); await metrics.send('Performance.enable');
  await page.evaluate(() => {
    const frames: number[] = []; let previous = performance.now();
    const sample = (time: number) => { frames.push(time-previous); previous=time; (window as unknown as {ikoFrames:number[]}).ikoFrames=frames; if(frames.length<400) requestAnimationFrame(sample); }; requestAnimationFrame(sample);
  });
  const panStart = performance.now(); await page.mouse.move(700,700); await page.mouse.down({button:'middle'});
  for(let i=0;i<60;i++) await page.mouse.move(700-i*6,700-i*2);
  await page.mouse.up({button:'middle'}); const panMs=performance.now()-panStart;
  const zoomStart=performance.now(); for(let i=0;i<12;i++) await page.mouse.wheel(0,i<6?100:-100);
  await page.waitForTimeout(250); const zoomMs=performance.now()-zoomStart;
  // Frame samples cover pan and zoom; the reload below starts a fresh page.
  const samples=await page.evaluate(() => (window as unknown as {ikoFrames:number[]}).ikoFrames.slice().sort((a,b)=>a-b));
  // Back to the saved origin view so device 0 is on screen for the drag.
  await page.evaluate(project => localStorage.removeItem(`iko-connect-viewport:${project}`), id); await page.reload();
  await expect(page.locator('.device-layer [data-node-id]').first()).toBeVisible();
  const header = page.locator('[data-node-id="device-0"] .node-header'); await header.click();
  const box = (await header.boundingBox())!; const dragStart=performance.now();
  await page.mouse.move(box.x+10,box.y+8); await page.mouse.down();
  for(let i=0;i<30;i++) await page.mouse.move(box.x+10+i*3,box.y+8+i);
  await page.mouse.up(); const dragMs=performance.now()-dragStart;
  const cable=page.locator('.cable-layer [data-edge-id="cable-0"]');await cable.press('Enter');
  const bend=page.locator('.route-bend').first();await expect(bend).toBeVisible();
  const bendStart=performance.now();await bend.press('ArrowDown');const bendMs=performance.now()-bendStart;
  const reconnectStart=performance.now();await page.getByRole('button',{name:/Reconnect target/}).press('Enter');
  await page.locator('[data-node-id="device-0"] .connection-dot[data-port-id="in-4"]').press('Enter');
  await expect(page.getByRole('status').filter({hasText:'Reconnected'})).toBeVisible();const reconnectMs=performance.now()-reconnectStart;
  const saveStart=performance.now();await expect.poll(async()=> (await(await request.get(`/api/projects/${id}`)).json()).document.edges[0].targetNodeId).toBe('device-0');const saveLatencyMs=performance.now()-saveStart;
  const savedDocument=(await(await request.get(`/api/projects/${id}`)).json()).document;
  const serialization=await page.evaluate(doc=> {const start=performance.now(),text=JSON.stringify(doc),serialized=performance.now();localStorage.setItem('iko-performance-probe',text);const stored=performance.now();localStorage.removeItem('iko-performance-probe');return {jsonMs:serialized-start,storageMs:stored-serialized};},savedDocument);
  const browserMetrics = (await metrics.send('Performance.getMetrics')).metrics;
  const report={label:process.env.IKO_PERF_LABEL??'current',browser:info.project.name,viewport:page.viewportSize(),nodes:500,cables:2000,bytes,loadMs,panMs,zoomMs,dragMs,bendMs,reconnectMs,saveLatencyMs,serialization,frameP95Ms:samples[Math.floor(samples.length*.95)],heapBytes:browserMetrics.find(item=>item.name==='JSHeapUsedSize')?.value,renderedNodes:await page.locator('.device-layer [data-node-id]').count(),renderedCables:await page.locator('.cable-layer [data-edge-id]').count(),svgElements:await page.locator('svg.canvas *').count()};
  console.log(JSON.stringify(report)); await info.attach('canvas-performance',{body:JSON.stringify(report,null,2),contentType:'application/json'});
  expect(report.frameP95Ms).toBeLessThan(250); // Broad guard for catastrophic stalls; reference budgets live in PERFORMANCE_ROADMAP.md.
  if(process.env.IKO_DISABLE_CULLING!=='true') {expect(report.svgElements).toBeLessThan(6000);expect(report.heapBytes).toBeLessThan(150*1024*1024);}
  const scriptBytes = () => performance.getEntriesByType('resource').reduce((total, entry) => total + (/\.js(?:$|\?)/.test(entry.name) ? (entry as PerformanceResourceTiming).decodedBodySize : 0), 0);
  const editorScriptBytes = await page.evaluate(scriptBytes);
  const shareResponse = await request.post(`/api/projects/${id}/share`, { headers: { Origin: 'https://localhost:4361', 'X-CSRF-Token': csrf }, data: { automaticRouting: false } });
  expect(shareResponse.status()).toBe(200);
  const {path} = await shareResponse.json();
  const context = await page.context().browser()!.newContext({ ignoreHTTPSErrors: true, viewport: page.viewportSize()!, storageState: {cookies:[],origins:[]} });
  try {
    const viewer = await context.newPage(), viewStarted = performance.now();
    await viewer.goto(`https://localhost:4361${path}`);
    await expect(viewer.locator('.device-layer [data-node-id]').first()).toBeVisible();
    const viewLoadMs = performance.now()-viewStarted;
    const viewerScriptBytes = await viewer.evaluate(scriptBytes);
    const viewerReport = { label: 'read-only', nodes: 500, cables: 2000, loadMs: viewLoadMs, editorScriptBytes, viewerScriptBytes, svgElements: await viewer.locator('svg.canvas *').count() };
    console.log(JSON.stringify(viewerReport));
    await info.attach('viewer-performance', {body:JSON.stringify(viewerReport,null,2),contentType:'application/json'});
    expect(viewerScriptBytes).toBeLessThan(editorScriptBytes);
    expect(viewerReport.svgElements).toBeLessThan(6000);
    await expect(viewer.getByLabel('Editor sidebar')).toHaveCount(0);
  } finally { await context.close(); }
});
