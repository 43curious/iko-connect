import { expect, it } from 'vitest';
import type { Edge, Node } from '../types/graph';
import { GRID, cableCorridorGap, nodeHeight, pointsToSvgPath, portDirection, portPosition, routeEdges, segmentRelation } from '../components/canvas/geometry';
import type { EdgeRouteInput } from '../components/canvas/geometry';
import { alignNodesForCables } from '../store/canvasStore';
import { validateRoutingResult } from '../components/canvas/routingValidation';
import { cableCategory } from './cableCategories';
import { processRoutingRequest } from '../components/canvas/routingWorkerCore';

it('packs disconnected components into compact aligned rows instead of preserving empty vertical gaps', () => {
  const nodes: Node[] = [0, 12000, 36000].map((y, i) => ({
    id: `device-${i}`, label: `Device ${i}`, category: 'Custom', headerColor: '#000', position: { x: 0, y },
    ports: [{ id: 'in', label: 'IN', side: 'input', signalType: 'analog_audio' }],
  }));
  const aligned = alignNodesForCables(nodes, []);
  for (let i = 1; i < aligned.length; i++) {
    const gap = aligned[i].position.y - aligned[i - 1].position.y - nodeHeight(aligned[i - 1]);
    expect(gap).toBeGreaterThanOrEqual(GRID * 2);
    expect(gap).toBeLessThan(GRID * 3);
    expect(aligned[i].position.x).toBe(aligned[0].position.x);
  }
});

it('packs smaller connected devices beside a tall mixed-signal component without a global empty category gap', () => {
  const source: Node = { id: 'rack', label: 'Rack', category: 'Custom', headerColor: '#000', position: { x: 0, y: 0 }, ports: [
    { id: 'audio', label: 'AUDIO 1', side: 'output', signalType: 'analog_audio' },
    { id: 'video', label: 'SDI 1', side: 'output', signalType: 'sdi' },
    ...Array.from({ length: 62 }, (_, i) => ({ id: `extra-${i}`, label: `AUDIO ${i + 2}`, side: 'output' as const, signalType: 'analog_audio' as const })),
  ] };
  const targets: Node[] = ['audio', 'video'].map((id, i) => ({ id, label: id, category: 'Custom', headerColor: '#000', position: { x: 500, y: 0 }, ports: [{ id: 'in', label: 'IN', side: 'input', signalType: i ? 'sdi' : 'analog_audio' }] }));
  const edges: Edge[] = targets.map(target => ({ id: target.id, sourceNodeId: source.id, sourcePortId: target.id, targetNodeId: target.id, targetPortId: 'in' }));
  const aligned = alignNodesForCables([source, ...targets], edges), byId = new Map(aligned.map(node => [node.id, node]));
  const gap = byId.get('video')!.position.y - byId.get('audio')!.position.y - nodeHeight(targets[0]);
  expect(gap).toBeGreaterThanOrEqual(GRID * 3);
  expect(gap).toBeLessThan(GRID * 4);
  const inputs = edges.map(edge => {
    const from = byId.get(edge.sourceNodeId)!, to = byId.get(edge.targetNodeId)!;
    const port = from.ports.find(port => port.id === edge.sourcePortId)!;
    return { id: edge.id, sourceNodeId: from.id, targetNodeId: to.id, source: portPosition(from, port.id), target: portPosition(to, 'in'), sourceSide: portDirection(from, port), targetSide: portDirection(to, to.ports[0]), category: cableCategory(port) };
  });
  const routes = routeEdges(inputs, aligned);
  expect(routes.every(route => route.status === 'routed' && !route.crossings.length)).toBe(true);
  expect(validateRoutingResult(inputs, aligned, routes)).toEqual([]);
});

it('does not drift the diagram when compact fan-out is auto-aligned again', () => {
  const source: Node = { id: 'source', label: 'Source', category: 'Custom', headerColor: '#000', position: { x: 0, y: 0 }, ports: [0, 1].map(i => ({ id: `out-${i}`, label: `OUT ${i + 1}`, side: 'output', signalType: 'analog_audio' })) };
  const targets: Node[] = [0, 1].map(i => ({ id: `target-${i}`, label: 'Target', category: 'Custom', headerColor: '#000', position: { x: 500, y: i * 240 }, ports: [{ id: 'in', label: 'IN', side: 'input', signalType: 'analog_audio' }] }));
  const edges: Edge[] = targets.map((target, i) => ({ id: target.id, sourceNodeId: source.id, sourcePortId: `out-${i}`, targetNodeId: target.id, targetPortId: 'in' }));
  const aligned = alignNodesForCables([source, ...targets], edges);
  expect(alignNodesForCables(aligned, edges)).toEqual(aligned);
});

it('sizes cable corridors on routing lanes rather than one component-grid cell per cable', () => {
  expect(cableCorridorGap(10)).toBeLessThanOrEqual(GRID * 6);
  expect(cableCorridorGap(10)).toBeGreaterThanOrEqual(64 + 9 * 8);
  expect(cableCorridorGap(0)).toBe(GRID * 3);
  expect(cableCorridorGap(10) % GRID).toBe(0);
});

it('recognizes cables crowding an elbow even when their centerlines do not intersect', () => {
  expect(segmentRelation({ a: { x: 0, y: 0 }, b: { x: 100, y: 0 } }, { a: { x: 104, y: -100 }, b: { x: 104, y: -4 } }, 8, 8)).toBe('too-close');
  expect(segmentRelation({ a: { x: 100, y: 0 }, b: { x: 100, y: 100 } }, { a: { x: 104, y: -4 }, b: { x: 220, y: -4 } }, 8, 8)).toBe('too-close');
});

it('keeps automatic turns clear of a pinned cable, draws unsafe pins and flags them', () => {
  const fixed: EdgeRouteInput = { id: 'fixed', source: { x: 0, y: 0 }, target: { x: 300, y: 100 }, sourceNodeId: 'a', targetNodeId: 'b', category: 'audio' };
  const points = [fixed.source, { x: 100, y: 0 }, { x: 100, y: 100 }, fixed.target];
  const pinned = { ...fixed, waypoints: points.slice(1, -1) };
  const edge: EdgeRouteInput = { id: 'turn', source: { x: 104, y: -100 }, sourceSide: 'south', target: { x: 220, y: -4 }, sourceNodeId: 'c', targetNodeId: 'd', category: 'audio' };
  const [fixedRoute, automatic] = routeEdges([pinned, edge], []);
  expect(fixedRoute.points).toEqual(points);
  expect(automatic.status).toBe('routed');
  for (let i = 1; i < automatic.points.length; i++) for (let j = 1; j < points.length; j++) {
    expect(segmentRelation({ a: automatic.points[i - 1], b: automatic.points[i] }, { a: points[j - 1], b: points[j] }, 2, 2)).not.toBe('too-close');
  }
  // A pin the user placed on top of another cable is kept (never hidden) and
  // the independent validator reports the crowding so the UI can warn.
  const manual = routeEdges([pinned, { ...edge, waypoints: [{ x: 101, y: -4 }] }], [])[1];
  expect(manual.status).toBe('routed');
  expect(manual.points).toContainEqual({ x: 101, y: -4 });
  const crowded: EdgeRouteInput = { ...edge, source: { x: 101, y: -100 }, target: { x: 220, y: 50 } };
  const badPoints = [crowded.source, { x: 101, y: 50 }, crowded.target];
  const badRoutes = [{ id: fixed.id, points }, { id: edge.id, points: badPoints }].map(route => ({ ...route, status: 'routed' as const, path: pointsToSvgPath(route.points), crossings: [] }));
  expect(validateRoutingResult([fixed, crowded], [], badRoutes).some(violation => violation.code === 'lane-spacing')).toBe(true);
  const inputs = [pinned, edge];
  const workerOptions = { portMargin: 28, laneSpacing: 8, obstacleClearance: 12 };
  const worker = processRoutingRequest({ requestId: 1, edges: inputs, nodes: [], options: workerOptions });
  expect(worker.error).toBeUndefined();
  expect(worker.routes).toEqual(routeEdges(inputs, [], workerOptions));
  expect(worker.routes!.every(route => route.status === 'routed')).toBe(true);
  expect(validateRoutingResult(inputs, [], worker.routes!)).toEqual([]);
});

it('still permits categorized fan-out from one shared connector', () => {
  const edges: EdgeRouteInput[] = [100, 220, 340].map((y, i) => ({ id: `fan-${i}`, source: { x: 0, y: 100 }, target: { x: 480, y }, sourceNodeId: 'source', targetNodeId: `target-${i}`, category: 'audio' }));
  const routes = routeEdges(edges, []);
  expect(routes.every(route => route.status === 'routed')).toBe(true);
  expect(validateRoutingResult(edges, [], routes)).toEqual([]);
});
