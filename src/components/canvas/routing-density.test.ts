import { describe, expect, it } from 'vitest';
import type { Node } from '../../types/graph';
import { portPositions, routeEdges } from './geometry';
import { validateRoutingResult } from './routingValidation';

/** A grid of devices whose cables jump across rows, so many share the outer ring and the gaps between devices. */
const crossRowScene = (count: number, cables: number) => {
  const nodes: Node[] = Array.from({ length: count }, (_, i) => ({ id: `device-${i}`, label: `D${i}`, category: 'Custom', headerColor: '#334155', position: { x: 48 + (i % 25) * 400, y: 168 + Math.floor(i / 25) * 260 },
    ports: (['input', 'output'] as const).flatMap(side => [0, 1, 2, 3].map(p => ({ id: `${side === 'input' ? 'in' : 'out'}-${p}`, label: `${side} ${p + 1}`, side, signalType: 'sdi' as const }))) }));
  const edges = Array.from({ length: cables }, (_, i) => {
    const k = Math.floor(i / count), source = nodes[i % count], target = nodes[(i + 1 + k * 7) % count];
    const sp = portPositions(source).get(`out-${k}`)!, tp = portPositions(target).get(`in-${k}`)!;
    return { id: `cable-${i}`, source: sp.position, target: tp.position, sourceNodeId: source.id, targetNodeId: target.id, sourceSide: sp.direction, targetSide: tp.direction, category: 'video' as const };
  });
  return { nodes, edges };
};

describe('dense cross-row routing', () => {
  it('keeps 300 cross-row cables free of overlaps, tight lanes and turns on crossings', { timeout: 30_000 }, () => {
    const { nodes, edges } = crossRowScene(100, 300);
    expect(validateRoutingResult(edges, nodes, routeEdges(edges, nodes))).toEqual([]);
  });

  // Issue #11: past what any real rack holds, a few cables still share lanes.
  // These ceilings record the current quality so it can only improve.
  it('keeps residual conflicts bounded at 1,000 cross-row cables', { timeout: 30_000 }, () => {
    const { nodes, edges } = crossRowScene(250, 1000);
    const routes = routeEdges(edges, nodes);
    expect(routes.filter(route => route.blocked)).toEqual([]);
    const counts: Record<string, number> = {};
    for (const violation of validateRoutingResult(edges, nodes, routes)) counts[violation.code] = (counts[violation.code] ?? 0) + 1;
    expect(counts['cable-overlap'] ?? 0).toBeLessThanOrEqual(36);
    expect(counts['turn-on-crossing'] ?? 0).toBeLessThanOrEqual(72);
    expect(counts['lane-spacing'] ?? 0).toBe(0);
    expect(Object.keys(counts).filter(code => !['cable-overlap', 'turn-on-crossing', 'lane-spacing'].includes(code))).toEqual([]);
  });
});
