import { describe, expect, it } from 'vitest';
import type { Node, Port } from '../../types/graph';
import { cableCategory } from '../../graph/cableCategories';
import { createRoutingStats, portPositions, routeEdges } from './geometry';
import type { EdgeRouteInput } from './geometry';
import { validateRoutingResult } from './routingValidation';

// A small live-production system (cameras, switcher, recorder, monitor,
// converter, projector). The previous router dropped four of these cables.
const port = (id: string, label: string, side: Port['side'], signalType: Port['signalType']): Port => ({ id, label, side, signalType });
const device = (id: string, x: number, y: number, ports: Port[]): Node => ({ id, label: id, category: 'Custom', headerColor: '#333', position: { x, y }, ports });
const nodes: Node[] = [
  ...[0, 1, 2, 3].map(i => device(`cam${i}`, 48, 96 + i * 120, [port('sdi', 'SDI OUT', 'output', 'sdi'), port('tally', 'TALLY IN', 'input', 'gpio')])),
  device('sw', 456, 120, [
    ...[1, 2, 3, 4, 5, 6].map(i => port(`in${i}`, `SDI IN ${i}`, 'input', 'sdi')),
    ...[1, 2, 3].map(i => port(`out${i}`, `PGM OUT ${i}`, 'output', 'sdi')),
    ...[1, 2, 3, 4].map(i => port(`tally${i}`, `TALLY OUT ${i}`, 'output', 'gpio')),
  ]),
  device('rec', 888, 72, [port('in1', 'SDI IN 1', 'input', 'sdi'), port('in2', 'SDI IN 2', 'input', 'sdi'), port('loop', 'LOOP OUT', 'output', 'sdi')]),
  device('mon', 888, 360, [port('in1', 'SDI IN 1', 'input', 'sdi'), port('in2', 'SDI IN 2', 'input', 'sdi')]),
  device('conv', 456, 600, [port('in1', 'SDI IN', 'input', 'sdi'), port('out1', 'HDMI OUT', 'output', 'hdmi')]),
  device('proj', 888, 600, [port('in1', 'HDMI IN', 'input', 'hdmi')]),
];
const links: [string, string, string, string, string][] = [
  ...[0, 1, 2, 3].map(i => [`c${i}`, `cam${i}`, 'sdi', 'sw', `in${i + 1}`] as [string, string, string, string, string]),
  ...[0, 1, 2, 3].map(i => [`t${i}`, 'sw', `tally${i + 1}`, `cam${i}`, 'tally'] as [string, string, string, string, string]),
  ['p1', 'sw', 'out1', 'rec', 'in1'], ['p2', 'sw', 'out2', 'mon', 'in1'], ['p3', 'sw', 'out3', 'conv', 'in1'],
  ['l1', 'rec', 'loop', 'mon', 'in2'], ['h1', 'conv', 'out1', 'proj', 'in1'], ['r1', 'rec', 'loop', 'sw', 'in5'],
];
const edges: EdgeRouteInput[] = links.map(([id, s, sp, t, tp]) => {
  const from = nodes.find(node => node.id === s)!, to = nodes.find(node => node.id === t)!;
  const a = portPositions(from).get(sp)!, b = portPositions(to).get(tp)!;
  return { id, source: a.position, target: b.position, sourceNodeId: s, targetNodeId: t, sourceSide: a.direction, targetSide: b.direction, category: cableCategory(from.ports.find(p => p.id === sp)!) };
});

describe('AV production scene', () => {
  it('routes every cable cleanly, deterministically and independent of input order', () => {
    const stats = createRoutingStats();
    const routes = routeEdges(edges, nodes, { stats });
    expect(routes.map(route => route.status)).toEqual(Array(edges.length).fill('routed'));
    expect(routes.filter(route => route.blocked)).toEqual([]);
    expect(validateRoutingResult(edges, nodes, routes)).toEqual([]);
    expect(routeEdges(edges, nodes)).toEqual(routes);
    const byId = (list: typeof routes) => Object.fromEntries(list.map(route => [route.id, route]));
    expect(byId(routeEdges([...edges].reverse(), nodes))).toEqual(byId(routes));
    expect(stats.expandedStates).toBeLessThan(50_000);
  });
});
