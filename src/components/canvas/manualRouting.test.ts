import { describe, expect, it } from 'vitest';
import { insertRouteWaypoint, moveRouteWaypoint, nearestRoutePoint, routeManualConnection, routeWaypoints, snapCablePoint } from './manualRouting';
import { useCanvasStore } from '../../store/canvasStore';
import { canvasDataFromState, normalizeCanvasData } from '../../store/canvasDocument';
import type { Node, XY } from '../../types/graph';
import { isOrthogonalPath, routeEdges } from './geometry';

const path = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 200 }, { x: 400, y: 200 }];

describe('manual cable editing', () => {
  it('projects insertion clicks onto the closest cable segment', () => {
    expect(nearestRoutePoint(path, { x: 96, y: 6 })).toEqual({ point: { x: 96, y: 0 }, segment: 0, distance: 6 });
    expect(nearestRoutePoint(path, { x: 208, y: 96 })).toEqual({ point: { x: 200, y: 96 }, segment: 1, distance: 8 });
    expect(nearestRoutePoint(path, { x: 440, y: 200 })).toEqual({ point: { x: 400, y: 200 }, segment: 2, distance: 40 });
    expect(nearestRoutePoint([], { x: 0, y: 0 })).toBeUndefined();
    expect(nearestRoutePoint([{ x: 0, y: 0 }, { x: 0, y: 0 }], { x: 3, y: 4 })?.distance).toBe(5);
  });

  it('draws all ordered pins, including collinear pins and returns, without simplification', () => {
    const waypoints = [{ x: 128, y: 100 }, { x: 200, y: 100 }, { x: 128, y: 100 }, { x: 128, y: 200 }];
    const input = { id: 'manual', source: { x: 0, y: 100 }, target: { x: 400, y: 200 }, sourceNodeId: 'source', targetNodeId: 'target', waypoints };
    const before = structuredClone(input), route = routeManualConnection(input);
    expect(route.points.slice(2, 6)).toEqual(waypoints);
    expect(route.path).toBe('M0,100 H32 H128 H200 H128 V200 H368 H400');
    expect(isOrthogonalPath(route.points)).toBe(true);
    expect(input).toEqual(before);
  });

  it('keeps connector directions and draws pins that the automatic router rejects', () => {
    const input = { id: 'manual', source: { x: -80, y: 24 }, target: { x: 640, y: 144 }, sourceNodeId: 'source', targetNodeId: 'target', waypoints: [{ x: 128, y: 48 }] };
    const blocker: Node = { id: 'blocker', label: 'Blocker', category: 'Custom', headerColor: '#000', position: { x: 0, y: 0 }, ports: [] };
    expect(routeEdges([input], [blocker])[0]).toMatchObject({ status: 'routed', blocked: true });
    const manual = routeManualConnection(input);
    expect(manual.points).toContainEqual(input.waypoints[0]);
    expect(manual.path).toContain('V48');
    const vertical = routeManualConnection({ ...input, source: { x: 108, y: 100 }, target: { x: 400, y: 300 }, sourceSide: 'south', targetSide: 'north' });
    expect(vertical.points[1]).toEqual({ x: 108, y: 128 });
    expect(vertical.points.at(-2)).toEqual({ x: 400, y: 272 });
    expect(isOrthogonalPath(vertical.points)).toBe(true);
  });

  it('freezes automatic corners but retains existing collinear/off-grid pins', () => {
    expect(routeWaypoints(path)).toEqual(path.slice(1, -1));
    const pins = [{ x: 108, y: 0 }, { x: 200, y: 0 }];
    expect(routeWaypoints(path, pins)).toBe(pins);
    expect(snapCablePoint({ x: 33, y: 46 })).toEqual({ x: 32, y: 48 });
  });

  it('inserts before, between, or after pins according to the nearest run', () => {
    const pins = routeWaypoints(path), before = structuredClone({ path, pins });
    for (const [point, index] of [[{ x: 96, y: -64 }, 0], [{ x: 248, y: 96 }, 1], [{ x: 304, y: 160 }, 2]] as [XY, number][]) {
      const result = insertRouteWaypoint(path, pins, point);
      expect(result.index).toBe(index);
      expect(result.waypoints).toEqual([...pins.slice(0, index), point, ...pins.slice(index)]);
    }
    expect({ path, pins }).toEqual(before);
  });

  it('retains collinear pins when adding to an already manual route', () => {
    const line = [0, 64, 128, 192].map(x => ({ x, y: 100 }));
    const pins = line.slice(1, -1);
    expect(insertRouteWaypoint(line, pins, { x: 96, y: 132 })).toEqual({
      waypoints: [pins[0], { x: 96, y: 132 }, pins[1]], index: 1,
    });
    expect(insertRouteWaypoint(line, pins, pins[0])).toEqual({ waypoints: pins, index: 0 });
  });

  it('allows the first bend on a straight cable and rejects invalid/overflow pins', () => {
    expect(insertRouteWaypoint([path[0], path.at(-1)!], [], { x: 240, y: 48 }).waypoints).toEqual([{ x: 240, y: 48 }]);
    const pins = Array.from({ length: 256 }, (_, x) => ({ x, y: 0 }));
    expect(insertRouteWaypoint(path, pins, { x: 300, y: 48 })).toEqual({ waypoints: pins, index: -1 });
    expect(insertRouteWaypoint(path, [], { x: NaN, y: 48 }).index).toBe(-1);
  });

  it('shifts both ends of vertical/horizontal runs only perpendicular to the run', () => {
    const vertical = [{ x: 108, y: 100 }, { x: 108, y: 300 }, { x: 500, y: 300 }];
    expect(moveRouteWaypoint(vertical, 0, { x: 8, y: 24 }, true)).toEqual([{ x: 116, y: 100 }, { x: 116, y: 300 }, vertical[2]]);
    expect(moveRouteWaypoint(vertical, 1, { x: 8, y: 24 }, true)).toEqual([vertical[0], { x: 108, y: 324 }, { x: 500, y: 324 }]);
    expect(moveRouteWaypoint(vertical, 0, { x: 0, y: 24 }, true)).toBe(vertical);
    expect(moveRouteWaypoint(vertical, 0, { x: 8, y: 24 })).toEqual([{ x: 116, y: 124 }, vertical[1], vertical[2]]);
    expect(moveRouteWaypoint(vertical, 2, { x: 8, y: 24 }, true)).toBe(vertical);
    expect(vertical[0]).toEqual({ x: 108, y: 100 });
  });

  it('commits exact editor coordinates once, supports undo/redo/reset, and survives serialization', () => {
    const previous = useCanvasStore.getState();
    try {
      const edge = { id: 'manual', sourceNodeId: 'a', sourcePortId: 'out', targetNodeId: 'b', targetPortId: 'in' };
      const node = (id: string, side: 'input' | 'output') => ({ id, label: id, category: 'Video', headerColor: '#000', position: { x: id === 'a' ? 0 : 720, y: 0 }, ports: [{ id: side === 'output' ? 'out' : 'in', label: 'SDI 1', side, signalType: 'sdi' as const }] });
      useCanvasStore.getState().loadShared({ nodes: [node('a', 'output'), node('b', 'input')], edges: [edge], spaces: [], vlans: [], viewport: { x: 0, y: 0, zoom: 1 } });
      const pins = [{ x: 108, y: 100 }, { x: 108, y: 300 }];
      let pending = pins;
      for (let x = 8; x <= 32; x += 8) pending = moveRouteWaypoint(pins, 0, { x, y: 0 }, true);
      expect(useCanvasStore.getState().past).toHaveLength(0);
      useCanvasStore.getState().setEdgeWaypoints(edge.id, pending, false);
      const saved = structuredClone(pending);
      pending[0].x += 100;
      expect(useCanvasStore.getState().edges[0].waypoints).toEqual(saved);
      expect(useCanvasStore.getState().past).toHaveLength(1);
      const revision = useCanvasStore.getState().geometryRevision;
      useCanvasStore.getState().setEdgeWaypoints(edge.id, saved, false);
      expect(useCanvasStore.getState().geometryRevision).toBe(revision);
      useCanvasStore.getState().undo();
      expect(useCanvasStore.getState().edges).toEqual([edge]);
      useCanvasStore.getState().redo();
      expect(useCanvasStore.getState().edges[0].waypoints).toEqual(saved);
      const document = normalizeCanvasData(JSON.parse(JSON.stringify(canvasDataFromState(useCanvasStore.getState()))))!;
      useCanvasStore.getState().loadShared(document);
      expect(useCanvasStore.getState().edges[0].waypoints).toEqual(saved);
      useCanvasStore.getState().updateNode('a', { position: { x: 48, y: 96 } });
      expect(useCanvasStore.getState().edges[0].waypoints).toEqual(saved);
      useCanvasStore.getState().resetEdgeRoute(edge.id);
      expect(useCanvasStore.getState().edges[0].waypoints).toBeUndefined();
      useCanvasStore.getState().undo();
      expect(useCanvasStore.getState().edges[0].waypoints).toEqual(saved);
    } finally { useCanvasStore.setState(previous, true); }
  });
});
