import { describe, expect, it } from 'vitest';
import type { Node } from '../../types/graph';
import { cableObstacleRect, createRoutingScene, createRoutingStats, isOrthogonalPath, orthogonalPathHitsRect, routeEdges, routeEdgesInScene } from './geometry';
import { validateRoutingResult } from './routingValidation';

const representativeScene = () => {
  const endpoints: Node[] = Array.from({ length: 6 }, (_, i) => [
    { id: `source-${i}`, label: 'Source', category: 'Custom', headerColor: '#000', position: { x: 0, y: i * 120 }, ports: [] },
    { id: `target-${i}`, label: 'Target', category: 'Custom', headerColor: '#000', position: { x: 960, y: i * 120 }, ports: [] },
  ]).flat();
  const blockers: Node[] = Array.from({ length: 6 }, (_, i) => ({ id: `blocker-${i}`, label: 'Blocker', category: 'Custom', headerColor: '#000', position: { x: 360 + i % 2 * 240, y: i * 120 - 24 }, ports: [] }));
  const nodes = [...endpoints, ...blockers];
  const edges = Array.from({ length: 6 }, (_, i) => ({
    id: `cable-${i}`, source: { x: 216, y: i * 120 + 24 }, target: { x: 960, y: i * 120 + 24 },
    sourceNodeId: `source-${i}`, targetNodeId: `target-${i}`, sourceSide: 'east' as const, targetSide: 'west' as const,
  }));
  return { nodes, blockers, edges };
};

describe('representative routing scene', () => {
  it('remains deterministic and obstacle-safe when a scene is reused', { timeout: 30_000 }, () => {
    const { nodes, blockers, edges } = representativeScene();
    const scene = createRoutingScene(nodes), stats = createRoutingStats(), first = routeEdgesInScene(edges, scene, { stats }), second = routeEdgesInScene(edges, scene);
    expect(stats.expandedStates).toBeGreaterThan(0);
    expect(stats.expandedStates).toBeLessThan(100_000);
    expect(stats.sparseSearches).toBeGreaterThan(0);
    expect(validateRoutingResult(edges, nodes, first)).toEqual([]);
    const crossingReports = first.reduce((sum, route) => sum + route.crossings.length, 0);
    expect(crossingReports).toBeLessThanOrEqual(16);
    if (crossingReports === 16) {
      const length = first.reduce((sum, route) => sum + route.points.slice(1).reduce((total, point, i) =>
        total + Math.abs(point.x - route.points[i].x) + Math.abs(point.y - route.points[i].y), 0), 0);
      expect(length).toBeLessThanOrEqual(7888);
    }

    expect(second).toEqual(first);
    expect(routeEdges(edges, nodes)).toEqual(first);
    for (const route of first) {
      expect(route.status).toBe('routed');
      expect(isOrthogonalPath(route.points)).toBe(true);
      for (const blocker of blockers) expect(orthogonalPathHitsRect(route.points, cableObstacleRect(blocker))).toBe(false);
    }
  });

  it('does not expand a route to reach an unrelated distant obstacle', () => {
    const edge = { id: 'near', source: { x: 0, y: 120 }, target: { x: 420, y: 120 }, sourceNodeId: 'source', targetNodeId: 'target' };
    const near: Node = { id: 'near-blocker', label: 'Blocker', category: 'Custom', headerColor: '#000', position: { x: 160, y: 40 }, ports: [] };
    const far: Node = { ...near, id: 'far-blocker', position: { x: 5000, y: 5000 } };
    const stats = createRoutingStats(), baseline = createRoutingStats();
    const result = routeEdges([edge], [near, far], { stats });
    expect(result).toEqual(routeEdges([edge], [near], { stats: baseline }));
    expect(result[0].status).toBe('routed');
    expect(stats.expandedStates).toBeGreaterThan(0);
    expect(stats.expandedStates).toBeLessThanOrEqual(baseline.expandedStates * 2 + 100);
  });

  it('validates an unobstructed straight cable without invoking A*', () => {
    const stats = createRoutingStats();
    const [route] = routeEdges([{ id: 'direct', source: { x: 0, y: 80 }, target: { x: 400, y: 80 }, sourceNodeId: 'source', targetNodeId: 'target' }], [], { stats });
    expect(route.status).toBe('routed');
    expect(stats).toMatchObject({ searches: 0, directRoutes: 1 });
  });

  it('ignores the number of remote components when padding a local search', () => {
    const edge = { id: 'local', source: { x: 0, y: 120 }, target: { x: 420, y: 120 }, sourceNodeId: 'a', targetNodeId: 'b' };
    const blocker: Node = { id: 'block', label: 'Block', category: 'Custom', headerColor: '#000', position: { x: 160, y: 40 }, ports: [] };
    const remote = Array.from({ length: 300 }, (_, i) => ({ ...blocker, id: `remote-${i}`, position: { x: 5000 + i * 300, y: 5000 } }));
    const baseline = createRoutingStats(), stats = createRoutingStats();
    expect(routeEdges([edge], [blocker, ...remote], { stats })).toEqual(routeEdges([edge], [blocker], { stats: baseline }));
    expect(stats.expandedStates).toBe(baseline.expandedStates);
    expect(stats.envelopes).toBe(baseline.envelopes);
  });

  it('validates an L-shaped cable without A*', () => {
    const edge = { id: 'elbow', source: { x: 0, y: 0 }, target: { x: 400, y: 160 }, sourceNodeId: 'a', targetNodeId: 'b' };
    const stats = createRoutingStats(), routes = routeEdges([edge], [], { stats });
    expect(routes[0].status).toBe('routed');
    expect(stats).toMatchObject({ searches: 0, quickRoutes: 1 });
    expect(validateRoutingResult([edge], [], routes)).toEqual([]);
  });

  it.each([
    ['north', { x: 100, y: 200 }, { x: 300, y: 0 }],
    ['east', { x: 0, y: 100 }, { x: 300, y: 220 }],
    ['south', { x: 100, y: 0 }, { x: 300, y: 200 }],
    ['west', { x: 300, y: 100 }, { x: 0, y: 220 }],
  ] as const)('keeps both %s faces on a quick route', (face, source, target) => {
    const edge = { id: face, source, target, sourceNodeId: 'a', targetNodeId: 'b', sourceSide: face, targetSide: face };
    const stats = createRoutingStats(), routes = routeEdges([edge], [], { stats });
    expect(routes[0].status).toBe('routed');
    expect(stats).toMatchObject({ searches: 0, quickRoutes: 1 });
    expect(validateRoutingResult([edge], [], routes)).toEqual([]);
  });

  it('uses a Z-shaped shortcut when both elbows are obstructed', () => {
    const edge = { id: 'zigzag', source: { x: 0, y: 0 }, target: { x: 400, y: 160 }, sourceNodeId: 'a', targetNodeId: 'b' };
    const nodes: Node[] = [
      { id: 'upper', label: 'Upper', category: 'Custom', headerColor: '#000', position: { x: 240, y: -72 }, ports: [] },
      { id: 'lower', label: 'Lower', category: 'Custom', headerColor: '#000', position: { x: -192, y: 64 }, ports: [] },
    ];
    const stats = createRoutingStats(), routes = routeEdges([edge], nodes, { stats });
    expect(routes[0].status).toBe('routed');
    expect(stats).toMatchObject({ searches: 0, quickRoutes: 1 });
    expect(validateRoutingResult([edge], nodes, routes)).toEqual([]);
  });

  it('uses sparse tracks for a long obstacle detour beyond 2000px', () => {
    const blocker: Node = {
      id: 'wall', label: 'Wall', category: 'Custom', headerColor: '#000', position: { x: 200, y: -2200 },
      ports: Array.from({ length: 180 }, (_, i) => ({ id: `in-${i}`, label: `In ${i}`, side: 'input', signalType: 'analog_audio' })),
    };
    const edge = { id: 'long-detour', source: { x: 0, y: 0 }, target: { x: 600, y: 0 }, sourceNodeId: 'a', targetNodeId: 'b' };
    const stats = createRoutingStats(), routes = routeEdges([edge], [blocker], { stats });
    expect(routes[0].status).toBe('routed');
    expect(routes[0].points.some(point => Math.abs(point.y) > 2000)).toBe(true);
    expect(stats.sparseSearches).toBeGreaterThan(0);
    expect(stats.expandedStates).toBeLessThan(10_000);
    expect(validateRoutingResult([edge], [blocker], routes)).toEqual([]);
  });

  it('preserves off-grid waypoints and clearance on a large sparse scene', () => {
    const edges = [
      { id: 'a-manual', source: { x: 0, y: 0 }, target: { x: 10_000, y: 240 }, sourceNodeId: 'a', targetNodeId: 'b', waypoints: [{ x: 4500.5, y: 120.25 }] },
      { id: 'b-parallel', source: { x: 0, y: 16 }, target: { x: 10_000, y: 256 }, sourceNodeId: 'c', targetNodeId: 'd' },
    ];
    const stats = createRoutingStats(), routes = routeEdges(edges, [], { laneSpacing: 16, stats });
    expect(routes.every(route => route.status === 'routed')).toBe(true);
    expect(stats.sparseSearches).toBeGreaterThan(0);
    expect(stats.expandedStates).toBeLessThan(10_000);
    expect(validateRoutingResult(edges, [], routes, { laneSpacing: 16 })).toEqual([]);
    expect(routeEdges([...edges].reverse(), [], { laneSpacing: 16 }).reverse()).toEqual(routes);
  });

  it('reports unavoidable crossings inside sparse arcs, never at bends', () => {
    const edges = [
      { id: 'a-loop', source: { x: 0, y: 0 }, target: { x: 0, y: 0 }, sourceNodeId: 'a', targetNodeId: 'b', sourceSide: 'east' as const, targetSide: 'east' as const,
        waypoints: [{ x: 3200, y: -4000 }, { x: -4000, y: -4000 }, { x: -4000, y: 4000 }, { x: 3200, y: 4000 }] },
      { id: 'b-exit', source: { x: 0, y: 8 }, target: { x: 10_000, y: 8 }, sourceNodeId: 'c', targetNodeId: 'd', sourceSide: 'west' as const, targetSide: 'west' as const },
    ];
    const stats = createRoutingStats(), routes = routeEdges(edges, [], { ripUpIterations: 1, stats });
    expect(routes.every(route => route.status === 'routed')).toBe(true);
    expect(routes[1].crossings.length).toBeGreaterThan(0);
    expect(stats.sparseSearches).toBeGreaterThan(0);
    expect(stats.expandedStates).toBeLessThan(10_000);
    expect(validateRoutingResult(edges, [], routes)).toEqual([]);
  });

  it('keeps sparse routes valid across deterministic congested scenes', () => {
    for (let seed = 0; seed < 12; seed++) {
      const nodes: Node[] = Array.from({ length: 8 }, (_, i) => ({
        id: `block-${i}`, label: 'Block', category: 'Custom', headerColor: '#000',
        position: { x: 1000 + (i * 877 + seed * 193) % 8000, y: (i * 97 + seed * 53) % 400 - 120 }, ports: [],
      }));
      const edges = Array.from({ length: 4 }, (_, i) => ({
        id: `edge-${i}`, source: { x: 0, y: i * 80 + 0.5 }, target: { x: 10_000, y: (3 - i) * 80 + 0.25 },
        sourceNodeId: `s-${i}`, targetNodeId: `t-${i}`,
      }));
      const stats = createRoutingStats(), routes = routeEdges(edges, nodes, { stats });
      expect(routes.every(route => route.status === 'routed'), `seed ${seed}`).toBe(true);
      expect(stats.sparseSearches).toBeGreaterThan(0);
      expect(validateRoutingResult(edges, nodes, routes), `seed ${seed}`).toEqual([]);
    }
  });

  it.runIf(process.env.ROUTING_BENCH)('reports fresh and reused-scene routing times (ms)', { timeout: 120_000 }, () => {
    const { nodes, edges } = representativeScene();
    const scene = createRoutingScene(nodes);
    const samples = (run: () => unknown) => Array.from({ length: 3 }, () => {
      const start = performance.now();
      run();
      return Math.round(performance.now() - start);
    }).sort((a, b) => a - b);
    // ponytail: three warm samples suffice for a regression signal, not a production SLA.
    let stats = createRoutingStats();
    const fullMs = samples(() => routeEdges(edges, nodes));
    const reusedSceneMs = samples(() => { stats = createRoutingStats(); routeEdgesInScene(edges, scene, { stats }); });
    console.info('routing benchmark', { fullMs, reusedSceneMs, lastRunStats: stats });
  });
});
