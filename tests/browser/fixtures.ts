import { test as base, expect } from '@playwright/test';
import type { CanvasData } from '../../src/store/canvasDocument';
export const diagram = (count = 1, cables = 0): CanvasData => ({
  nodes: Array.from({length:count}, (_, i) => ({ id: `device-${i}`, label: `Device ${i}`, category: 'Custom', headerColor: '#334155', position: { x: 48 + (i % 25) * 400, y: 168 + Math.floor(i / 25) * 260 }, ports: (['input', 'output'] as const).flatMap(side => [0,1].map(p => ({ id: `${side === 'input' ? 'in' : 'out'}-${p}`, groupId: `${side}s`, label: `${side === 'input' ? 'IN' : 'OUT'} ${p + 1}`, side, signalType: 'sdi' as const }))) })),
  edges: Array.from({length:cables}, (_, i) => ({ id: `cable-${i}`, sourceNodeId: `device-${i % count}`, sourcePortId: `out-${i % 2}`, targetNodeId: `device-${(i + 1) % count}`, targetPortId: `in-${i % 2}`, waypoints: [] })),
  spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 },
});
export const test = base.extend<{ csrf: string; createProject: (document?:CanvasData) => Promise<string> }>({
  // Every page in every test must run under the Content-Security-Policy.
  page: async ({ page }, use) => {
    const violations: string[] = [];
    page.on('console', message => { if (/Content Security Policy/i.test(message.text())) violations.push(`${page.url()}: ${message.text().slice(0, 160)}`); });
    await use(page);
    expect(violations, 'Content-Security-Policy violations').toEqual([]);
  },
  csrf: async ({ request }, use) => {
    const response = await request.get('/app/');
    const token = (await response.text()).match(/name="iko-csrf" content="([^"]+)"/)?.[1];
    expect(token).toBeTruthy(); await use(token!);
  },
  createProject: async ({ request, csrf }, use) => {
    const ids: string[] = [];
    await use(async (document = diagram()) => {
      const result = await request.post('/api/projects', { headers: { Origin: 'https://localhost:4361', 'X-CSRF-Token': csrf }, data: { title: 'Browser fixture', document } });
      expect(result.status()).toBe(201); const {id} = await result.json(); ids.push(id); return id;
    });
    for (const id of ids) await request.delete(`/api/projects/${id}`, { headers: { Origin: 'https://localhost:4361', 'X-CSRF-Token': csrf } });
  },
});
export { expect };
