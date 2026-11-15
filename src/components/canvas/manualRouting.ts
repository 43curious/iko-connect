import type { XY } from '../../types/graph';
import { addOrthogonal, outwardLead, PORT_MARGIN, ROUTING_PITCH, routeOrthogonalConnection, simplifyOrthogonalPoints } from './geometry';
import type { EdgeRouteInput } from './geometry';

/** Draw the chosen pins without obstacle searches, bundling, or moving any pin. */
export const routeManualConnection = (input: EdgeRouteInput) => {
  let points: XY[];
  if (input.waypoints?.length) {
    points = [input.source];
    addOrthogonal(points, outwardLead(input.source, input.sourceSide ?? 'output', PORT_MARGIN));
    for (const pin of input.waypoints) addOrthogonal(points, pin);
    addOrthogonal(points, outwardLead(input.target, input.targetSide ?? 'input', PORT_MARGIN));
    addOrthogonal(points, input.target);
  } else points = routeOrthogonalConnection(input.source, input.target, {
    sourceSide: input.sourceSide, targetSide: input.targetSide, portMargin: PORT_MARGIN,
  });
  // Do not simplify away collinear pins or deliberate returns in manual mode.
  const path = points.map((point, i) => i ? point.x === points[i - 1].x ? `V${point.y}` : `H${point.x}` : `M${point.x},${point.y}`).join(' ');
  return { points, path };
};

/** Reuse unchanged cables during a drag, retaining only the current document's routes. */
export class ManualRouteCache {
  private entries = new Map<string, { input: EdgeRouteInput; route: ReturnType<typeof routeManualConnection> }>();

  route(inputs: EdgeRouteInput[]) {
    const next = new Map<string, { input: EdgeRouteInput; route: ReturnType<typeof routeManualConnection> }>();
    const routes = new Map<string, ReturnType<typeof routeManualConnection>>();
    for (const input of inputs) {
      const cached = this.entries.get(input.id), previous = cached?.input;
      const unchanged = previous && previous.source.x === input.source.x && previous.source.y === input.source.y
        && previous.target.x === input.target.x && previous.target.y === input.target.y
        && previous.sourceSide === input.sourceSide && previous.targetSide === input.targetSide
        && previous.waypoints === input.waypoints;
      const entry = unchanged ? cached : { input, route: routeManualConnection(input) };
      next.set(input.id, entry);
      routes.set(input.id, entry.route);
    }
    this.entries = next;
    return routes;
  }
}

export const snapCablePoint = (point: XY): XY => ({
  x: Math.round(point.x / ROUTING_PITCH) * ROUTING_PITCH,
  y: Math.round(point.y / ROUTING_PITCH) * ROUTING_PITCH,
});

/** Move a pin freely, or both ends of a straight run perpendicular to that run. */
export const moveRouteWaypoint = (points: XY[], index: number, delta: XY, run = false) => {
  const a = points[index], b = points[index + 1];
  if (!a || run && (!b || a.x !== b.x && a.y !== b.y)) return points;
  const x = run && a.x !== b.x ? 0 : delta.x;
  const y = run && a.y !== b.y ? 0 : delta.y;
  if (!x && !y) return points;
  return points.map((point, i) => i === index || run && i === index + 1 ? { x: point.x + x, y: point.y + y } : point);
};

/** Freeze automatic corners on first edit; preserve existing pins on subsequent edits. */
export const routeWaypoints = (points: XY[], waypoints?: XY[]) =>
  waypoints?.length ? waypoints : simplifyOrthogonalPoints(points).slice(1, -1);

/** Find the closest point on a cable, including its connector stems. */
export const nearestRoutePoint = (points: XY[], point: XY) => {
  let nearest: { point: XY; segment: number; distance: number } | undefined;
  for (let segment = 0; segment < points.length - 1; segment++) {
    const a = points[segment], b = points[segment + 1], dx = b.x - a.x, dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length)) : 0;
    const projected = { x: a.x + t * dx, y: a.y + t * dy };
    const distance = Math.hypot(point.x - projected.x, point.y - projected.y);
    if (!nearest || distance < nearest.distance) nearest = { point: projected, segment, distance };
  }
  return nearest;
};

/** Insert beside the nearest run, not at the end of the cable's ordered pins. */
export const insertRouteWaypoint = (points: XY[], waypoints: XY[], point: XY) => {
  const duplicate = waypoints.findIndex(pin => pin.x === point.x && pin.y === point.y);
  if (duplicate !== -1) return { waypoints, index: duplicate };
  if (waypoints.length >= 256 || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return { waypoints, index: -1 };
  const segment = nearestRoutePoint(points, point)?.segment ?? 0;
  let cursor = 0, index = waypoints.length;
  for (let i = 0; i < waypoints.length; i++) {
    const pin = waypoints[i];
    const found = points.findIndex((p, j) => j >= cursor && p.x === pin.x && p.y === pin.y);
    if (found > segment) { index = i; break; }
    if (found !== -1) cursor = found + 1;
  }
  return { waypoints: [...waypoints.slice(0, index), { ...point }, ...waypoints.slice(index)], index };
};
