import { expect, it } from 'vitest';
import type { EdgeRouteInput } from './geometry';
import { ManualRouteCache, routeManualConnection } from './manualRouting';

it('recomputes only affected manual cables as nodes and bends move', () => {
  const cache = new ManualRouteCache();
  const inputs: EdgeRouteInput[] = Array.from({ length: 2000 }, (_, i) => ({
    id: String(i), source: { x: i * 300, y: 0 }, target: { x: i * 300 + 250, y: 120 },
    sourceNodeId: `source-${i}`, targetNodeId: `target-${i}`, sourceSide: 'east', targetSide: 'west',
  }));
  const original = cache.route(inputs);
  const edited = inputs.map((input, i) => ({ ...input, ...(i === 0 ? { source: { x: 24, y: 24 } } : i === 1 ? { waypoints: [{ x: 400, y: 64 }] } : {}) }));
  const updated = cache.route(edited);
  expect([...updated.values()].filter((route, i) => route !== original.get(String(i)))).toHaveLength(2);
  expect(updated.get('0')).toEqual(routeManualConnection(edited[0]));
  expect(updated.get('1')).toEqual(routeManualConnection(edited[1]));
  const changedDirection = { ...edited[0], sourceSide: 'north' as const };
  expect(cache.route([changedDirection]).get('0')).toEqual(routeManualConnection(changedDirection));
  expect(cache.route([inputs[1]]).has('0')).toBe(false);
  expect(cache.route(inputs).get('0')).not.toBe(original.get('0'));
});
