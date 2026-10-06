import { expect, it } from 'vitest';
import type { Edge, Node } from '../types/graph';
import { CABLE_LANE_SPACING, cableObstacleRect, pointsToRoundedSvgPath, portDirection, portPosition, routeEdges } from '../components/canvas/geometry';
import type { EdgeRouteInput } from '../components/canvas/geometry';
import { validateRoutingResult } from '../components/canvas/routingValidation';
import { processRoutingRequest } from '../components/canvas/routingWorkerCore';
import { alignNodesForCables } from '../store/canvasStore';

it('draws gently rounded elbows without moving route points or overrunning short segments', () => {
  const points = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 4 }, { x: 40, y: 4 }], original = structuredClone(points);
  expect(pointsToRoundedSvgPath(points)).toBe('M0,0 H18 Q20,0 20,2 V2 Q20,4 22,4 H40');
  expect(pointsToRoundedSvgPath([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }])).toBe('M0,0 H96 Q100,0 100,4 V100');
  expect(pointsToRoundedSvgPath([points[0], points[1]])).toBe('M0,0 H20');
  expect(pointsToRoundedSvgPath([])).toBe('');
  expect(points).toEqual(original);
});

const bundle = (count: number, offset: number): EdgeRouteInput[] => Array.from({ length: count }, (_, i) => ({
  id: `cable-${count - i}`, sourceNodeId: 'mixer', targetNodeId: 'processor', category: 'audio',
  source: { x: 0, y: i * 24 }, target: { x: 800, y: i * 24 + offset },
}));
const check = (inputs: EdgeRouteInput[], nodes: Node[] = []) => {
  const original = structuredClone(inputs), routes = routeEdges(inputs, nodes);
  expect(routes.every(route => route.status === 'routed' && !route.crossings.length)).toBe(true);
  expect(validateRoutingResult(inputs, nodes, routes)).toEqual([]);
  expect(routeEdges([...inputs].reverse(), nodes).reverse()).toEqual(routes);
  expect(inputs).toEqual(original);
  const worker = processRoutingRequest({ requestId: 1, edges: inputs, nodes, options: { portMargin: 28, laneSpacing: 8, obstacleClearance: 12 } });
  expect(worker.error).toBeUndefined();
  expect(worker.routes).toEqual(routes);
  return routes;
};

it('uses one evenly spaced, staggered trunk bank instead of alternating independent elbow locations', () => {
  const routes = check(bundle(5, 180));
  expect(routes.every(route => route.points.length === 4)).toBe(true);
  const trunks = routes.map(route => route.points[1].x);
  for (let i = 1; i < trunks.length; i++) expect(trunks[i - 1] - trunks[i]).toBe(CABLE_LANE_SPACING);
});

it('keeps the whole bundle together around a component, including cables with an individually clear shortcut', () => {
  const blocker: Node = { id: 'blocker', label: 'Equipment', category: 'Custom', headerColor: '#000', position: { x: 200, y: 48 },
    ports: Array.from({ length: 6 }, (_, i) => ({ id: `out-${i}`, label: `OUT ${i + 1}`, side: 'output', signalType: 'analog_audio' })) };
  const routes = check(bundle(8, 0), [blocker]);
  expect(routes.every(route => route.points.length === 6)).toBe(true);
  const rails = routes.map(route => route.points[2].y);
  expect(Math.max(...rails)).toBeLessThan(cableObstacleRect(blocker).y);
  for (let i = 1; i < rails.length; i++) {
    expect(rails[i] - rails[i - 1]).toBe(CABLE_LANE_SPACING);
    expect(routes[i].points[1].x - routes[i - 1].points[1].x).toBe(CABLE_LANE_SPACING);
    expect(routes[i - 1].points[3].x - routes[i].points[3].x).toBe(CABLE_LANE_SPACING);
  }
});

it('keeps return cables nested on one outer rail bank', () => {
  const inputs = bundle(4, -180).map(edge => ({ ...edge, source: { ...edge.source, x: 800 }, target: { ...edge.target, x: 0 } }));
  const routes = check(inputs);
  expect(routes.every(route => route.points.length === 6)).toBe(true);
  for (let i = 1; i < routes.length; i++) expect(Math.abs(routes[i].points[2].y - routes[i - 1].points[2].y)).toBe(CABLE_LANE_SPACING);
});

it('reserves a wider bank boundary between signal families', () => {
  const inputs = bundle(4, 180).map((edge, i): EdgeRouteInput => ({ ...edge, category: i < 2 ? 'audio' : 'video' }));
  const trunks = check(inputs).map(route => route.points[1].x);
  expect(trunks.slice(1).map((x, i) => trunks[i] - x)).toEqual([8, 24, 8]);
});

it('routes a coherent bundle around a fixed manual circuit instead of moving its waypoint', () => {
  const manual: EdgeRouteInput = { id: 'manual', sourceNodeId: 'fixed-source', targetNodeId: 'fixed-target', source: { x: 416, y: -100 }, target: { x: 416, y: 400 }, sourceSide: 'south', targetSide: 'north', category: 'audio', waypoints: [{ x: 416, y: 150 }] };
  const routes = check([...bundle(5, 180), manual]);
  expect(routes.slice(0, -1).every(route => route.points.length === 6)).toBe(true);
  expect(routes.at(-1)!.points).toEqual(routeEdges([manual], [])[0].points);
  expect(routes.at(-1)!.points).toContainEqual(manual.waypoints![0]);
});

it('orders components sharing a peer by the actual connected ports so fan-out does not cross itself', () => {
  const source: Node = { id: 'source', label: 'Mixer', category: 'Custom', headerColor: '#000', position: { x: 0, y: 0 },
    ports: Array.from({ length: 3 }, (_, i) => ({ id: `out-${i}`, label: `OUT ${i + 1}`, side: 'output', signalType: 'analog_audio' })) };
  const targets: Node[] = [400, 0, 200].map((y, i) => ({ id: `target-${i}`, label: 'Speaker', category: 'Custom', headerColor: '#000', position: { x: 500, y },
    ports: [{ id: 'in', label: 'IN', side: 'input', signalType: 'analog_audio' }] }));
  const edges: Edge[] = targets.map((node, i) => ({ id: node.id, sourceNodeId: source.id, sourcePortId: `out-${i}`, targetNodeId: node.id, targetPortId: 'in' }));
  const aligned = alignNodesForCables([source, ...targets], edges), byId = new Map(aligned.map(node => [node.id, node]));
  for (let i = 1; i < targets.length; i++) expect(byId.get(targets[i - 1].id)!.position.y).toBeLessThan(byId.get(targets[i].id)!.position.y);
  const inputs: EdgeRouteInput[] = edges.map(edge => {
    const from = byId.get(edge.sourceNodeId)!, to = byId.get(edge.targetNodeId)!;
    return { ...edge, source: portPosition(from, edge.sourcePortId), target: portPosition(to, edge.targetPortId), sourceSide: portDirection(from, from.ports.find(port => port.id === edge.sourcePortId)!), targetSide: portDirection(to, to.ports[0]), category: 'audio' };
  });
  expect(check(inputs, aligned).every(route => route.points.length <= 4)).toBe(true);
});
