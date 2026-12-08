import { describe, expect, it } from 'vitest';
import type { Edge, Node, Port, SignalType } from '../types/graph';
import { alignNodesForCables, useCanvasStore } from '../store/canvasStore';
import { GRID, cableCorridorGap, nodeHeight, nodeWidth, portDirection, portPosition, routeEdges, segmentRelation } from '../components/canvas/geometry';
import type { EdgeRouteInput } from '../components/canvas/geometry';
import { validateRoutingResult } from '../components/canvas/routingValidation';
import { processRoutingRequest } from '../components/canvas/routingWorkerCore';
import { cableCategory, cableLaneSpacing } from './cableCategories';
import { createGraphIndex, resolveEdges } from './indexes';

const device = (id: string, type: SignalType, side: Port['side'], y: number, space: string): Node => ({
  id, label: id, category: 'Custom', headerColor: '#000', space, position: { x: space === 'Studio' ? 0 : 500, y },
  ports: [{ id: 'port', label: type, signalType: type, side }],
});
const mixedScene = () => {
  const nodes = [
    device('audio-a', 'analog_audio', 'output', 500, 'Studio'), device('audio-b', 'digital_audio', 'output', 0, 'Studio'),
    device('video', 'sdi', 'output', 240, 'Studio'), device('network', 'ethernet', 'bidirectional', -200, 'Studio'),
    device('audio-a-in', 'analog_audio', 'input', 0, 'Control'), device('audio-b-in', 'digital_audio', 'input', 500, 'Control'),
    device('video-in', 'sdi', 'input', -100, 'Control'), device('switch', 'ethernet', 'bidirectional', 200, 'Control'),
  ];
  nodes.at(-1)!.layout = 'ethernet-switch';
  const edges: Edge[] = ['audio-a', 'audio-b', 'video', 'network'].map((sourceNodeId, i) => ({
    id: `cable-${i}`, sourceNodeId, sourcePortId: 'port', targetNodeId: i === 3 ? 'switch' : `${sourceNodeId}-in`, targetPortId: 'port',
  }));
  return { nodes, edges, spaces: [{ name: 'Studio', color: '#000' }, { name: 'Control', color: '#000' }] };
};
const inputs = (nodes: Node[], edges: Edge[]): EdgeRouteInput[] => resolveEdges(edges, createGraphIndex(nodes)).map(({ edge, sourceNode, sourcePort, targetNode, targetPort }) => ({
  id: edge.id, sourceNodeId: sourceNode.id, targetNodeId: targetNode.id,
  source: portPosition(sourceNode, sourcePort.id), target: portPosition(targetNode, targetPort.id),
  sourceSide: portDirection(sourceNode, sourcePort), targetSide: portDirection(targetNode, targetPort),
  category: cableCategory(sourcePort), waypoints: edge.waypoints,
}));

describe('categorized cable channels', () => {
  it('groups related transports without misclassifying NDI video as audio', () => {
    const category = (signalType: SignalType, label = '') => cableCategory({ signalType, label });
    expect(['analog_audio', 'digital_audio', 'madi', 'dante'].map(type => category(type as SignalType))).toEqual(Array(4).fill('audio'));
    expect(category('dante', 'NDI OUT 1')).toBe('video');
    expect(category('dante', 'DANTE OUT 1')).toBe('audio');
    expect(category('hdmi')).toBe('video');
    expect(category('fiber')).toBe('ethernet');
    expect(category('midi')).toBe('control');
    expect(category('power')).toBe('power');
    expect(cableLaneSpacing({ category: 'audio' }, { category: 'audio' }, 8)).toBe(8);
    expect(cableLaneSpacing({ category: 'audio' }, { category: 'video' }, 8)).toBe(GRID);
    expect(cableLaneSpacing({ category: 'audio' }, { category: 'video' }, 32)).toBe(32);
  });

  it('aligns components in shared audio/video/Ethernet bands across rooms and routes without crossings or extra bends', () => {
    const { nodes, edges, spaces } = mixedScene();
    const aligned = alignNodesForCables(nodes, edges, spaces), routedInputs = inputs(aligned, edges);
    expect(alignNodesForCables(nodes, edges, spaces)).toEqual(aligned);
    expect(aligned.map(node => node.ports)).toEqual(aligned.map(node => nodes.find(original => original.id === node.id)!.ports));
    for (const space of spaces) {
      const members = aligned.filter(node => node.space === space.name);
      const audio = members.filter(node => cableCategory(node.ports[0]) === 'audio');
      const video = members.find(node => cableCategory(node.ports[0]) === 'video')!;
      const network = members.find(node => cableCategory(node.ports[0]) === 'ethernet')!;
      expect(Math.max(...audio.map(node => node.position.y + nodeHeight(node))) + GRID * 3).toBeLessThanOrEqual(video.position.y);
      expect(video.position.y + nodeHeight(video) + GRID * 3).toBeLessThanOrEqual(network.position.y);
    }
    const routes = routeEdges(routedInputs, aligned);
    expect(routes.map(route => route.status)).toEqual(Array(4).fill('routed'));
    expect(validateRoutingResult(routedInputs, aligned, routes)).toEqual([]);
    expect(routes.every(route => !route.crossings.length)).toBe(true);
    expect(routes.slice(0, 3).every(route => route.points.length === 2)).toBe(true);
    expect(routes[3].points.length).toBeLessThanOrEqual(4);
    expect(routeEdges([...routedInputs].reverse(), aligned).reverse()).toEqual(routes);
    const worker = processRoutingRequest({ requestId: 1, edges: routedInputs, nodes: aligned, options: { portMargin: 28, laneSpacing: 8, obstacleClearance: 12 } });
    expect(worker.error).toBeUndefined();
    expect(worker.routes).toEqual(routes);
  });

  it('matches connection order across rooms even when every cable is audio', () => {
    const { nodes, edges, spaces } = mixedScene();
    const audioNodes = nodes.filter(node => cableCategory(node.ports[0]) === 'audio'), audioEdges = edges.slice(0, 2);
    const aligned = alignNodesForCables(audioNodes, audioEdges, spaces), routedInputs = inputs(aligned, audioEdges);
    const routes = routeEdges(routedInputs, aligned);
    expect(routes.every(route => route.status === 'routed' && route.points.length === 2)).toBe(true);
    expect(validateRoutingResult(routedInputs, aligned, routes)).toEqual([]);
  });

  it('widens inter-room corridors for busy bundles instead of squeezing them into a fixed gap', () => {
    const sources = Array.from({ length: 10 }, (_, i) => device(`source-${i}`, 'analog_audio', 'output', i * 120, 'Studio'));
    const targets = Array.from({ length: 10 }, (_, i) => device(`target-${i}`, 'analog_audio', 'input', i * 120, 'Control'));
    const edges = sources.map((source, i) => ({ id: `bundle-${i}`, sourceNodeId: source.id, sourcePortId: 'port', targetNodeId: targets[i].id, targetPortId: 'port' }));
    const aligned = alignNodesForCables([...sources, ...targets], edges);
    const studioRight = Math.max(...aligned.filter(node => node.space === 'Studio').map(node => node.position.x + nodeWidth(node)));
    const controlLeft = Math.min(...aligned.filter(node => node.space === 'Control').map(node => node.position.x));
    expect(controlLeft - studioRight).toBeGreaterThanOrEqual(cableCorridorGap(10));
    const routedInputs = inputs(aligned, edges), routes = routeEdges(routedInputs, aligned);
    expect(routes.every(route => route.status === 'routed' && route.points.length === 2)).toBe(true);
    expect(validateRoutingResult(routedInputs, aligned, routes)).toEqual([]);
  });

  it('keeps straight cables of different categories on their own connector rows and still flags crowding', () => {
    const audio = { id: 'fixed-audio', source: { x: 0, y: 100 }, target: { x: 300, y: 100 }, sourceNodeId: 'a', targetNodeId: 'b', category: 'audio' as const };
    const video = { id: 'video', source: { x: -80, y: 116 }, target: { x: 380, y: 116 }, sourceNodeId: 'c', targetNodeId: 'd', category: 'video' as const };
    const [audioRoute, route] = routeEdges([audio, video], []);
    expect(route.status).toBe('routed');
    expect(route.points.length).toBeLessThanOrEqual(6);
    for (let i = 1; i < route.points.length; i++) for (let j = 1; j < audioRoute.points.length; j++) {
      expect(['none', 'crossing']).toContain(segmentRelation({ a: route.points[i - 1], b: route.points[i] }, { a: audioRoute.points[j - 1], b: audioRoute.points[j] }, 2));
    }
    const fixed = { id: audio.id, status: 'routed' as const, points: [audio.source, audio.target], path: 'M0,100H300', crossings: [] };
    // The independent validator must also reject category crowding, not just the router.
    const touching = { ...video, source: { x: -80, y: 101 }, target: { x: 380, y: 101 } };
    const close = { id: video.id, status: 'routed' as const, points: [touching.source, touching.target], path: 'M-80,101 H380', crossings: [] };
    expect(validateRoutingResult([audio, touching], [], [fixed, close]).some(violation => violation.code === 'lane-spacing')).toBe(true);
    const bundled = routeEdges([audio, { ...audio, id: 'other-audio', source: { x: 0, y: 108 }, target: { x: 300, y: 108 } }], []);
    expect(bundled.every(route => route.status === 'routed' && route.points.length === 2)).toBe(true);
  });

  it('keeps mixed-device ports in place while separating their outgoing channels', () => {
    const bridge: Node = { ...device('bridge', 'analog_audio', 'output', 0, 'Studio'), ports: [
      { id: 'audio', label: 'AUDIO 1', side: 'output', signalType: 'analog_audio' },
      { id: 'video', label: 'SDI 1', side: 'output', signalType: 'sdi' },
      { id: 'network', label: 'ETH 1', side: 'bidirectional', signalType: 'ethernet' },
    ] };
    const targets = [device('speaker', 'analog_audio', 'input', 240, 'Control'), device('display', 'sdi', 'input', 0, 'Control'), device('switch', 'ethernet', 'bidirectional', -200, 'Control')];
    targets[2].layout = 'ethernet-switch';
    const edges = bridge.ports.map((port, i) => ({ id: port.id, sourceNodeId: bridge.id, sourcePortId: port.id, targetNodeId: targets[i].id, targetPortId: 'port' }));
    const aligned = alignNodesForCables([bridge, ...targets], edges);
    expect(aligned.find(node => node.id === bridge.id)!.ports).toBe(bridge.ports);
    const routedInputs = inputs(aligned, edges), routes = routeEdges(routedInputs, aligned);
    expect(routes.every(route => route.status === 'routed' && !route.crossings.length)).toBe(true);
    expect(validateRoutingResult(routedInputs, aligned, routes)).toEqual([]);
  });

  it('reserves manual routes before automatic category channels in every routing pass', () => {
    const manual: EdgeRouteInput = { id: 'z-manual', source: { x: 0, y: 0 }, target: { x: 300, y: 0 }, sourceNodeId: 'a', targetNodeId: 'b', category: 'audio', waypoints: [{ x: 80, y: -80 }, { x: 240, y: -80 }] };
    const automatic: EdgeRouteInput = { id: 'a-automatic', source: { x: -80, y: -64 }, target: { x: 380, y: -64 }, sourceNodeId: 'c', targetNodeId: 'd', category: 'video' };
    const routes = routeEdges([automatic, manual], []);
    expect(routes.every(route => route.status === 'routed')).toBe(true);
    expect(routes[1].points).toEqual(routeEdges([manual], [])[0].points);
    for (const waypoint of manual.waypoints!) expect(routes[1].points).toContainEqual(waypoint);
    expect(validateRoutingResult([automatic, manual], [], routes)).toEqual([]);
  });

  it('keeps manual waypoints and makes category-aware alignment one undoable action', () => {
    const previous = useCanvasStore.getState();
    const { nodes, edges, spaces } = mixedScene();
    edges[0].waypoints = [{ x: 900, y: -600 }];
    try {
      useCanvasStore.setState({ nodes, edges, spaces, past: [], future: [], transaction: null });
      const store = useCanvasStore.getState();
      store.autoAlign();
      const aligned = useCanvasStore.getState().nodes;
      expect(useCanvasStore.getState().edges).toBe(edges);
      expect(useCanvasStore.getState().past).toHaveLength(1);
      store.autoAlign();
      expect(useCanvasStore.getState().nodes).toEqual(aligned);
      expect(useCanvasStore.getState().past).toHaveLength(1);
      store.undo();
      expect(useCanvasStore.getState().nodes).toEqual(nodes);
      store.redo();
      expect(useCanvasStore.getState().nodes).toEqual(aligned);
      expect(useCanvasStore.getState().edges[0].waypoints).toEqual([{ x: 900, y: -600 }]);
    } finally {
      useCanvasStore.setState(previous, true);
    }
  });
});
