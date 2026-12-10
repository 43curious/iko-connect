import type { Node, Port, XY } from '../../types/graph';
import { routeCables } from './router';
import type { CableCategory } from '../../graph/cableCategories';

export const GRID = 24;
export const HALF_GRID = GRID / 2;
export const NODE_WIDTH = 216;
export const HEADER_HEIGHT = 30;
export const ROW_HEIGHT = GRID;
export const MIN_ROWS = 2;
export const GROUP_GAP = GRID;
export const PORT_MARGIN = 28;
export const CABLE_LANE_SPACING = 8;
/** Routing uses its own fine grid; component placement remains on the 24px GRID. */
export const ROUTING_PITCH = 8;

export const snapToGrid = (n: number) => Math.round(n / GRID) * GRID;
export const snapToHalfGrid = (n: number) => Math.round(n / HALF_GRID) * HALF_GRID;
/** Two connector leads plus routing-lane pitch, rounded to the component grid. */
export const cableCorridorGap = (lanes: number) => Math.max(GRID * 3,
  Math.ceil((2 * Math.ceil(PORT_MARGIN / ROUTING_PITCH) * ROUTING_PITCH + Math.max(0, lanes - 1) * CABLE_LANE_SPACING) / GRID) * GRID);
export const snapXY = (p: XY): XY => ({ x: snapToGrid(p.x), y: snapToGrid(p.y) });

const groupName = (label: string) => label.replace(/\s+\d+$/, '');
const groupGapsBefore = (ports: { label: string }[], i: number) => ports.slice(1, i + 1).filter((p, n) => groupName(p.label) !== groupName(ports[n].label)).length;
const sideHeight = (ports: { label: string }[]) => Math.max(MIN_ROWS, ports.length) * ROW_HEIGHT + groupGapsBefore(ports, ports.length - 1) * GROUP_GAP;

export const isSinglePortNode = (node: Node) => node.ports.length === 1;
export const isEthernetRail = (_node: Node, port: Port) => port.signalType === 'ethernet';
export const isEthernetSwitch = (node: Node) => node.layout === 'ethernet-switch';
export const SWITCH_PORT_PITCH = GRID;
const longestEthernetLabel = (node: Node) => Math.max(1, ...node.ports.filter(port => port.signalType === 'ethernet').flatMap(port => [port.label, ...(port.aliases ?? [])]).map(label => label.length));
export const ethernetPortPitch = (node: Node) => isEthernetSwitch(node) ? SWITCH_PORT_PITCH : Math.max(SWITCH_PORT_PITCH, Math.ceil((longestEthernetLabel(node) * 3 + 6) / HALF_GRID) * HALF_GRID);
export const ethernetLabelDepth = (node: Node) => isEthernetSwitch(node) ? GRID * 2 : Math.max(GRID * 2, Math.ceil((longestEthernetLabel(node) * 4.25 + 18) / GRID) * GRID);
export const portSide = (port: Pick<Port, 'side' | 'position'> & Partial<Pick<Port, 'signalType'>>, layout?: Node['layout']): 'input' | 'output' => layout === 'ethernet-switch' ? (port.signalType === 'ethernet' || port.position === 'bottom' ? 'output' : 'input') : port.side === 'bidirectional' ? (port.position === 'right' || port.position === 'bottom' ? 'output' : 'input') : port.side;
export type PortFace = 'north' | 'east' | 'south' | 'west';
// Ethernet connectors share one rail on the edge the switch chooses (older
// documents' per-port top/bottom positions are ignored); other connectors keep their own face.
const switchFace = (node: Node, port: Port): PortFace => port.signalType === 'ethernet' ? node.ethernetFace === 'top' ? 'north' : 'south' : port.position === 'bottom' ? 'south' : 'north';
const switchRailSize = (node: Node) => Math.max(1, ...(['north', 'south'] as const).map(face => node.ports.filter(port => switchFace(node, port) === face).length));
const railNodeWidth = (ports: number, pitch: number) => {
  const span = Math.max(0, ports - 1) * pitch, minimum = Math.max(NODE_WIDTH, (ports + 1) * pitch);
  return span + Math.ceil((minimum - span) / GRID) * GRID;
};
export const nodeWidth = (node: Node) => {
  const ethernet = node.ports.filter(port => isEthernetRail(node, port)).length, pitch = ethernetPortPitch(node);
  return isEthernetSwitch(node) ? railNodeWidth(switchRailSize(node), pitch) : ethernet ? railNodeWidth(ethernet, pitch) : NODE_WIDTH;
};
export const portDirection = (node: Node, port: Port): PortFace => isEthernetSwitch(node) ? switchFace(node, port) : isEthernetRail(node, port) ? 'south' : portSide(port) === 'input' ? 'west' : 'east';
export const nodeHeight = (node: Node) => {
  const ethernet = node.ports.some(port => isEthernetRail(node, port)), sidePorts = node.ports.filter(port => !isEthernetRail(node, port));
  if (isEthernetSwitch(node)) {
    const rails = Number(node.ports.some(port => switchFace(node, port) === 'north')) + Number(node.ports.some(port => switchFace(node, port) === 'south'));
    return Math.max(100, ethernetLabelDepth(node) * Math.max(1, rails) + 40);
  }
  if (isSinglePortNode(node) && !ethernet) return GRID * 2;
  return snapToGrid(HEADER_HEIGHT + 18 + Math.max(sideHeight(sidePorts.filter(port => portSide(port) === 'input')), sideHeight(sidePorts.filter(port => portSide(port) === 'output')))) + (ethernet ? ethernetLabelDepth(node) : 0);
};
export const switchNameStripeY = (node: Node): number => {
  const top = node.ports.some(port => switchFace(node, port) === 'north'), bottom = node.ports.some(port => switchFace(node, port) === 'south');
  return top && !bottom ? nodeHeight(node) - 40 : bottom && !top ? 0 : nodeHeight(node) / 2 - 20;
};

export const toWorld = (client: XY, svg: SVGSVGElement, viewport: { x: number; y: number; zoom: number }): XY => {
  const r = svg.getBoundingClientRect();
  return { x: (client.x - r.left - viewport.x) / viewport.zoom, y: (client.y - r.top - viewport.y) / viewport.zoom };
};

export const portPosition = (node: Node, portId: string): XY => {
  const port = node.ports.find(p => p.id === portId);
  if (!port) return node.position;
  if (isEthernetSwitch(node)) {
    const face = portDirection(node, port), top = face === 'north', rail = node.ports.filter(item => portDirection(node, item) === face), i = Math.max(0, rail.findIndex(item => item.id === portId));
    const pitch = ethernetPortPitch(node), railWidth = (rail.length - 1) * pitch, start = (nodeWidth(node) - railWidth) / 2;
    return { x: node.position.x + start + i * pitch, y: node.position.y + (top ? 0 : nodeHeight(node)) };
  }
  if (isEthernetRail(node, port)) {
    const rail = node.ports.filter(item => isEthernetRail(node, item)), i = Math.max(0, rail.findIndex(item => item.id === portId)), pitch = ethernetPortPitch(node);
    return { x: node.position.x + (nodeWidth(node) - pitch * (rail.length - 1)) / 2 + i * pitch, y: node.position.y + nodeHeight(node) };
  }
  const side = portSide(port);
  if (isSinglePortNode(node)) return { x: node.position.x + (side === 'input' ? 0 : nodeWidth(node)), y: node.position.y + GRID };
  const sidePorts = node.ports.filter(p => !isEthernetRail(node, p) && portSide(p) === side);
  const i = Math.max(0, sidePorts.findIndex(p => p.id === portId));
  return { x: node.position.x + (side === 'input' ? 0 : nodeWidth(node)), y: node.position.y + HEADER_HEIGHT + 18 + i * ROW_HEIGHT + groupGapsBefore(sidePorts, i) * GROUP_GAP };
};

/** Measure all sockets together, avoiding a full port scan for each socket. */
export const portPositions = (node: Node, width = nodeWidth(node), height = nodeHeight(node)) => {
  const positions = new Map<string, { position: XY; direction: PortFace }>();
  const faces = new Map<PortFace, Port[]>();
  for (const port of node.ports) {
    const face = portDirection(node, port);
    const ports = faces.get(face) ?? [];
    ports.push(port); faces.set(face, ports);
  }
  const pitch = ethernetPortPitch(node);
  for (const [face, ports] of faces) {
    let gaps = 0, previousGroup = '';
    ports.forEach((port, i) => {
      let position: XY;
      if (face === 'north' || face === 'south') {
        position = { x: node.position.x + (width - (ports.length - 1) * pitch) / 2 + i * pitch,
          y: node.position.y + (face === 'north' ? 0 : height) };
      } else {
        const group = groupName(port.label);
        if (i && group !== previousGroup) gaps++;
        previousGroup = group;
        position = { x: node.position.x + (face === 'west' ? 0 : width),
          y: node.position.y + (isSinglePortNode(node) ? GRID : HEADER_HEIGHT + 18 + i * ROW_HEIGHT + gaps * GROUP_GAP) };
      }
      positions.set(port.id, { position, direction: face });
    });
  }
  return positions;
};

export const shortestNodeY = (node: Node, connections: { node: Node; ownPortId: string; otherPortId: string }[]) => {
  if (!connections.length) return node.position.y;
  const ownY = (portId: string) => portPosition(node, portId).y - node.position.y;
  const candidates = connections.map(connection => portPosition(connection.node, connection.otherPortId).y - ownY(connection.ownPortId)).sort((a, b) => a - b);
  return snapToGrid(candidates[Math.floor(candidates.length / 2)]);
};

export type Rect = { x: number; y: number; w: number; h: number };
export const nodeRect = (node: Node): Rect => ({ x: node.position.x, y: node.position.y, w: nodeWidth(node), h: nodeHeight(node) });
/** Extra clearance on the exterior face occupied by a title bar. */
export const cableObstacleRect = (node: Node, margin = HALF_GRID): Rect => {
  let top = margin, right = margin, bottom = margin, left = margin;
  if (isEthernetSwitch(node)) {
    const stripe = switchNameStripeY(node);
    if (stripe === 0) top += GRID;
    else if (stripe + 40 === nodeHeight(node)) bottom += GRID;
  } else if (isSinglePortNode(node) && !node.ports.some(port => isEthernetRail(node, port))) {
    if (portSide(node.ports[0]) === 'input') right += GRID;
    else left += GRID;
  } else top += GRID;
  return { x: node.position.x - left, y: node.position.y - top, w: nodeWidth(node) + left + right, h: nodeHeight(node) + top + bottom };
};

export type PortSide = 'input' | 'output' | PortFace;
export type OrthogonalRouteOptions = {
  sourceSide?: PortSide;
  targetSide?: PortSide;
  portMargin?: number;
  gridSize?: number;
  laneOffset?: number;
  backRouteClearance?: number;
  forceBackRoute?: boolean;
  detourY?: number;
  sourceBounds?: Rect;
  targetBounds?: Rect;
  waypoints?: XY[];
};

const finite = (value: number) => Number.isFinite(value) ? value : 0;
const validPoint = (point: XY): XY => ({ x: finite(point.x), y: finite(point.y) });
const samePoint = (a: XY, b: XY) => a.x === b.x && a.y === b.y;
const axis = (side: PortSide) => side === 'north' || side === 'south' ? 'V' : 'H';
/** Unsnapped orthogonal port offset used by direct/fallback routing (manual mode uses `outwardLead`; automatic routing uses `router.ts:leadPoint`). */
const portLead = (point: XY, side: PortSide, margin: number): XY => {
  if (side === 'north') return { x: point.x, y: point.y - margin };
  if (side === 'south') return { x: point.x, y: point.y + margin };
  return { x: point.x + (side === 'input' || side === 'west' ? -margin : margin), y: point.y };
};
const snapValue = (value: number, gridSize?: number) => gridSize && gridSize > 0 ? Math.round(value / gridSize) * gridSize : value;
export const addOrthogonal = (points: XY[], target: XY) => {
  const from = points.at(-1)!;
  if (samePoint(from, target)) return;
  if (from.x !== target.x && from.y !== target.y) points.push({ x: target.x, y: from.y });
  points.push(target);
};

/** Removes duplicates/collinear points and repairs diagonal input with deterministic elbows. */
export const simplifyOrthogonalPoints = (input: XY[]): XY[] => {
  const orthogonal: XY[] = [];
  for (const raw of input.map(validPoint)) {
    if (!orthogonal.length) { orthogonal.push(raw); continue; }
    addOrthogonal(orthogonal, raw);
  }
  const simplified: XY[] = [];
  for (const point of orthogonal) {
    if (simplified.length && samePoint(point, simplified.at(-1)!)) continue;
    while (simplified.length >= 2) {
      const a = simplified.at(-2)!, b = simplified.at(-1)!;
      if (!((a.x === b.x && b.x === point.x) || (a.y === b.y && b.y === point.y))) break;
      simplified.pop();
    }
    simplified.push(point);
  }
  return simplified;
};

export const isOrthogonalPath = (points: XY[]) => points.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)) && points.slice(1).every((point, i) => point.x === points[i].x || point.y === points[i].y);
export const pointsToSvgPath = (input: XY[]) => simplifyOrthogonalPoints(input).map((point, i, points) => i ? (point.x === points[i - 1].x ? `V${point.y}` : `H${point.x}`) : `M${point.x},${point.y}`).join(' ');

/** Presentation only: routing, waypoints, and crossing reports remain orthogonal. */
export const pointsToRoundedSvgPath = (input: XY[]) => {
  const points = simplifyOrthogonalPoints(input);
  if (points.length < 3) return pointsToSvgPath(points);
  const commands = [`M${points[0].x},${points[0].y}`];
  for (let i = 1; i < points.length - 1; i++) {
    const previous = points[i - 1], corner = points[i], next = points[i + 1];
    const radius = Math.min(CABLE_LANE_SPACING / 2,
      (Math.abs(previous.x - corner.x) + Math.abs(previous.y - corner.y)) / 2,
      (Math.abs(next.x - corner.x) + Math.abs(next.y - corner.y)) / 2);
    const before = { x: corner.x + Math.sign(previous.x - corner.x) * radius, y: corner.y + Math.sign(previous.y - corner.y) * radius };
    const after = { x: corner.x + Math.sign(next.x - corner.x) * radius, y: corner.y + Math.sign(next.y - corner.y) * radius };
    commands.push(previous.x === corner.x ? `V${before.y}` : `H${before.x}`, `Q${corner.x},${corner.y} ${after.x},${after.y}`);
  }
  const last = points.at(-1)!;
  commands.push(points.at(-2)!.x === last.x ? `V${last.y}` : `H${last.x}`);
  return commands.join(' ');
};

export const CABLE_HOP_RADIUS = 4;

/**
 * Rounded orthogonal path whose horizontal runs hop over the given crossing
 * points, so a crossing never reads as a T-junction. Hops closer than their
 * width merge into one wider arc; hops too near a corner are skipped.
 */
export const pointsToCableSvgPath = (input: XY[], hops: readonly XY[] = []) => {
  if (!hops.length) return pointsToRoundedSvgPath(input);
  const points = simplifyOrthogonalPoints(input);
  if (points.length < 2) return pointsToSvgPath(points);
  const radius = (i: number) => i <= 0 || i >= points.length - 1 ? 0 : Math.min(CABLE_LANE_SPACING / 2,
    (Math.abs(points[i - 1].x - points[i].x) + Math.abs(points[i - 1].y - points[i].y)) / 2,
    (Math.abs(points[i + 1].x - points[i].x) + Math.abs(points[i + 1].y - points[i].y)) / 2);
  const commands = [`M${points[0].x},${points[0].y}`];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1], horizontal = a.y === b.y;
    const direction = horizontal ? Math.sign(b.x - a.x) : Math.sign(b.y - a.y);
    const end = horizontal ? b.x - direction * radius(i + 1) : b.y - direction * radius(i + 1);
    if (horizontal && direction) {
      const start = a.x + direction * radius(i);
      const low = Math.min(start, end) + CABLE_HOP_RADIUS + 1, high = Math.max(start, end) - CABLE_HOP_RADIUS - 1;
      const xs = [...new Set(hops.filter(hop => hop.y === a.y && hop.x >= low && hop.x <= high).map(hop => hop.x))]
        .sort((p, q) => direction * (p - q));
      // Bulge upward on screen whichever way the run is drawn.
      const sweep = direction > 0 ? 1 : 0;
      for (let k = 0; k < xs.length;) {
        const from = xs[k] - direction * CABLE_HOP_RADIUS;
        let to = xs[k] + direction * CABLE_HOP_RADIUS;
        while (k + 1 < xs.length && direction * (xs[k + 1] - direction * CABLE_HOP_RADIUS - to) <= 0) to = xs[++k] + direction * CABLE_HOP_RADIUS;
        k++;
        commands.push(`H${from}`, `A${Math.abs(to - from) / 2},${CABLE_HOP_RADIUS} 0 0 ${sweep} ${to},${a.y}`);
      }
    }
    commands.push(horizontal ? `H${end}` : `V${end}`);
    if (i + 1 < points.length - 1) {
      const corner = b, next = points[i + 2], r = radius(i + 1);
      commands.push(`Q${corner.x},${corner.y} ${corner.x + Math.sign(next.x - corner.x) * r},${corner.y + Math.sign(next.y - corner.y) * r}`);
    }
  }
  return commands.join(' ');
};

/** Label anchor: the middle of the longest run, so a label always sits on its cable. */
export const cableLabelAnchor = (input: XY[]): { point: XY; horizontal: boolean } | undefined => {
  const points = simplifyOrthogonalPoints(input);
  if (points.length < 2) return undefined;
  let best = 0, length = -1;
  for (let i = 0; i < points.length - 1; i++) {
    const run = Math.abs(points[i + 1].x - points[i].x) + Math.abs(points[i + 1].y - points[i].y);
    if (run > length) { length = run; best = i; }
  }
  const a = points[best], b = points[best + 1];
  return { point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, horizontal: a.y === b.y };
};

const routeCost = (sourceLead: XY, targetLead: XY, laneY: number) => Math.abs(sourceLead.y - laneY) + Math.abs(sourceLead.x - targetLead.x) + Math.abs(targetLead.y - laneY);

/** Deterministic ConnectCAD-style schematic routing. It intentionally does not inspect unrelated devices. */
export const routeOrthogonalConnection = (rawSource: XY, rawTarget: XY, options: OrthogonalRouteOptions = {}): XY[] => {
  const source = validPoint(rawSource), target = validPoint(rawTarget);
  if (samePoint(source, target)) return [source];
  const sourceSide = options.sourceSide ?? 'output', targetSide = options.targetSide ?? 'input';
  const margin = Math.max(0, finite(options.portMargin ?? PORT_MARGIN));
  const laneOffset = finite(options.laneOffset ?? 0);
  const sourceLead = portLead(source, sourceSide, margin), targetLead = portLead(target, targetSide, margin);
  if (axis(sourceSide) === 'H') sourceLead.x = snapValue(sourceLead.x, options.gridSize);
  else sourceLead.y = snapValue(sourceLead.y, options.gridSize);
  if (axis(targetSide) === 'H') targetLead.x = snapValue(targetLead.x, options.gridSize);
  else targetLead.y = snapValue(targetLead.y, options.gridSize);

  if (options.waypoints?.length) {
    const points = [source, sourceLead];
    for (const waypoint of options.waypoints) addOrthogonal(points, { x: snapValue(finite(waypoint.x), options.gridSize), y: snapValue(finite(waypoint.y), options.gridSize) });
    addOrthogonal(points, targetLead); addOrthogonal(points, target);
    return simplifyOrthogonalPoints(points);
  }

  const horizontalTerminals = axis(sourceSide) === 'H' && axis(targetSide) === 'H';
  if (!options.forceBackRoute && horizontalTerminals && sourceLead.x <= targetLead.x) {
    if (source.y === target.y && laneOffset) return simplifyOrthogonalPoints([source, sourceLead, { x: sourceLead.x, y: source.y + laneOffset }, { x: targetLead.x, y: target.y + laneOffset }, targetLead, target]);
    const midX = snapValue((sourceLead.x + targetLead.x) / 2 + laneOffset, options.gridSize);
    return simplifyOrthogonalPoints([source, sourceLead, { x: midX, y: source.y }, { x: midX, y: target.y }, targetLead, target]);
  }

  let laneY = Number.isFinite(options.detourY) ? options.detourY! : (sourceLead.y + targetLead.y) / 2;
  if (!Number.isFinite(options.detourY) && options.sourceBounds && options.targetBounds) {
    const clearance = Math.max(0, finite(options.backRouteClearance ?? PORT_MARGIN));
    const above = Math.min(options.sourceBounds.y, options.targetBounds.y) - clearance;
    const below = Math.max(options.sourceBounds.y + options.sourceBounds.h, options.targetBounds.y + options.targetBounds.h) + clearance;
    laneY = [above, below].sort((a, b) => routeCost(sourceLead, targetLead, a) - routeCost(sourceLead, targetLead, b) || a - b)[0];
  }
  laneY = snapValue(laneY + laneOffset, options.gridSize);
  const sourceLaneX = snapValue(sourceLead.x + laneOffset, options.gridSize), targetLaneX = snapValue(targetLead.x + laneOffset, options.gridSize);
  return simplifyOrthogonalPoints([source, sourceLead, { x: sourceLaneX, y: sourceLead.y }, { x: sourceLaneX, y: laneY }, { x: targetLaneX, y: laneY }, { x: targetLaneX, y: targetLead.y }, targetLead, target]);
};

export type EdgeRouteInput = { id: string; source: XY; target: XY; sourceNodeId: string; targetNodeId: string; sourceSide?: PortSide; targetSide?: PortSide; waypoints?: XY[]; category?: CableCategory };
export type CableCrossing = { point: XY; withEdgeId: string; segmentIndex: number };
/** `blocked` routes could not avoid every component and are drawn as a flagged fallback, never hidden. */
export type RoutedEdge = { id: string; status: 'routed' | 'unroutable'; points: XY[]; path: string; crossings: CableCrossing[]; blocked?: boolean };
export type RouteEdgesOptions = {
  portMargin?: number;
  /** Pitch between parallel cables in a shared channel. */
  laneSpacing?: number;
  obstacleClearance?: number;
  stats?: RoutingStats;
};

/** Optional per-request counters; never influences routing decisions. */
export type RoutingStats = {
  searches: number;
  expandedStates: number;
  edgeMs: Record<string, number>;
};
export const createRoutingStats = (): RoutingStats => ({ searches: 0, expandedStates: 0, edgeMs: Object.create(null) });

export type OrthogonalSegment = { a: XY; b: XY };
export type SegmentRelation = 'none' | 'touch' | 'crossing' | 'overlap' | 'too-close';

const orderedInterval = (a: number, b: number): [number, number] => a <= b ? [a, b] : [b, a];
const inClosedInterval = (value: number, a: number, b: number) => value >= Math.min(a, b) && value <= Math.max(a, b);
const intervalOverlap = (a1: number, a2: number, b1: number, b2: number) => Math.min(Math.max(a1, a2), Math.max(b1, b2)) - Math.max(Math.min(a1, a2), Math.min(b1, b2));
const pointOnSegment = (segment: OrthogonalSegment, point: XY) => segment.a.x === segment.b.x
  ? point.x === segment.a.x && inClosedInterval(point.y, segment.a.y, segment.b.y)
  : point.y === segment.a.y && inClosedInterval(point.x, segment.a.x, segment.b.x);

/** Finite segment relation; cornerSpacing also checks clearance around finite ends. */
export const segmentRelation = (first: OrthogonalSegment, second: OrthogonalSegment, spacing = CABLE_LANE_SPACING, cornerSpacing = 0): SegmentRelation => {
  const aVertical = first.a.x === first.b.x, bVertical = second.a.x === second.b.x;
  if (aVertical !== bVertical) {
    const vertical = aVertical ? first : second, horizontal = aVertical ? second : first;
    const point = { x: vertical.a.x, y: horizontal.a.y };
    if (!pointOnSegment(vertical, point) || !pointOnSegment(horizontal, point)) {
      const dx = Math.max(Math.min(horizontal.a.x, horizontal.b.x) - point.x, point.x - Math.max(horizontal.a.x, horizontal.b.x), 0);
      const dy = Math.max(Math.min(vertical.a.y, vertical.b.y) - point.y, point.y - Math.max(vertical.a.y, vertical.b.y), 0);
      return dx < cornerSpacing && dy < cornerSpacing ? 'too-close' : 'none';
    }
    const atEndpoint = samePoint(point, vertical.a) || samePoint(point, vertical.b) || samePoint(point, horizontal.a) || samePoint(point, horizontal.b);
    return atEndpoint ? 'touch' : 'crossing';
  }

  const firstTrack = aVertical ? first.a.x : first.a.y, secondTrack = bVertical ? second.a.x : second.a.y;
  const [a1, a2] = orderedInterval(aVertical ? first.a.y : first.a.x, aVertical ? first.b.y : first.b.x);
  const [b1, b2] = orderedInterval(bVertical ? second.a.y : second.a.x, bVertical ? second.b.y : second.b.x);
  const overlap = intervalOverlap(a1, a2, b1, b2);
  if (firstTrack === secondTrack) {
    if (overlap > 0) return 'overlap';
    if (overlap === 0) return 'touch';
    return Math.min(Math.abs(a1 - b2), Math.abs(b1 - a2)) < spacing ? 'too-close' : 'none';
  }
  const distance = Math.abs(firstTrack - secondTrack);
  return overlap > 0 && distance < spacing || overlap > -cornerSpacing && distance < cornerSpacing ? 'too-close' : 'none';
};

const segmentHitsRectCoords = (ax: number, ay: number, bx: number, by: number, rect: Rect) => ax === bx
  ? ax > rect.x && ax < rect.x + rect.w && Math.max(ay, by) > rect.y && Math.min(ay, by) < rect.y + rect.h
  : ay > rect.y && ay < rect.y + rect.h && Math.max(ax, bx) > rect.x && Math.min(ax, bx) < rect.x + rect.w;
const segmentHitsRect = ({ a, b }: OrthogonalSegment, rect: Rect) => segmentHitsRectCoords(a.x, a.y, b.x, b.y, rect);
export const orthogonalPathHitsRect = (points: XY[], rect: Rect) => points.slice(1).some((point, i) => segmentHitsRect({ a: points[i], b: point }, rect));
const OCCUPANCY_BUCKET = ROUTING_PITCH * 8;
const rectBucketKey = (x: number, y: number) => (x + 1_000_000) * 2_000_001 + (y + 1_000_000);

class RectIndex {
  private readonly buckets = new Map<number, Rect[]>();
  constructor(rects: Rect[]) {
    for (const rect of rects) for (let x = Math.floor(rect.x / OCCUPANCY_BUCKET); x <= Math.floor((rect.x + rect.w) / OCCUPANCY_BUCKET); x++) for (let y = Math.floor(rect.y / OCCUPANCY_BUCKET); y <= Math.floor((rect.y + rect.h) / OCCUPANCY_BUCKET); y++) {
      const key = rectBucketKey(x, y), bucket = this.buckets.get(key) ?? [];
      bucket.push(rect);
      this.buckets.set(key, bucket);
    }
  }
  nearby(segment: OrthogonalSegment) {
    if (!this.buckets.size) return [];
    const found = new Set<Rect>();
    for (let x = Math.floor(Math.min(segment.a.x, segment.b.x) / OCCUPANCY_BUCKET); x <= Math.floor(Math.max(segment.a.x, segment.b.x) / OCCUPANCY_BUCKET); x++) for (let y = Math.floor(Math.min(segment.a.y, segment.b.y) / OCCUPANCY_BUCKET); y <= Math.floor(Math.max(segment.a.y, segment.b.y) / OCCUPANCY_BUCKET); y++) {
      for (const rect of this.buckets.get(rectBucketKey(x, y)) ?? []) found.add(rect);
    }
    return [...found];
  }
  hits(segment: OrthogonalSegment) {
    return this.hitsCoords(segment.a.x, segment.a.y, segment.b.x, segment.b.y);
  }
  hitsCoords(ax: number, ay: number, bx: number, by: number) {
    if (!this.buckets.size) return false;
    const x0 = Math.floor(Math.min(ax, bx) / OCCUPANCY_BUCKET), x1 = Math.floor(Math.max(ax, bx) / OCCUPANCY_BUCKET);
    const y0 = Math.floor(Math.min(ay, by) / OCCUPANCY_BUCKET), y1 = Math.floor(Math.max(ay, by) / OCCUPANCY_BUCKET);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const bucket = this.buckets.get(rectBucketKey(x, y));
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) if (segmentHitsRectCoords(ax, ay, bx, by, bucket[i])) return true;
    }
    return false;
  }
  hitsPoint(px: number, py: number) {
    if (!this.buckets.size) return false;
    const bucket = this.buckets.get(rectBucketKey(Math.floor(px / OCCUPANCY_BUCKET), Math.floor(py / OCCUPANCY_BUCKET)));
    if (!bucket) return false;
    for (let i = 0; i < bucket.length; i++) {
      const r = bucket[i];
      if (px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.h) return true;
    }
    return false;
  }
}

export const outwardLead = (point: XY, side: PortSide, margin: number, obstacle?: Rect): XY => {
  if (side === 'north') return { x: point.x, y: Math.floor(Math.min(point.y - margin, obstacle?.y ?? Infinity) / ROUTING_PITCH) * ROUTING_PITCH };
  if (side === 'south') return { x: point.x, y: Math.ceil(Math.max(point.y + margin, obstacle ? obstacle.y + obstacle.h : -Infinity) / ROUTING_PITCH) * ROUTING_PITCH };
  if (side === 'input' || side === 'west') return { x: Math.floor(Math.min(point.x - margin, obstacle?.x ?? Infinity) / ROUTING_PITCH) * ROUTING_PITCH, y: point.y };
  return { x: Math.ceil(Math.max(point.x + margin, obstacle ? obstacle.x + obstacle.w : -Infinity) / ROUTING_PITCH) * ROUTING_PITCH, y: point.y };
};
export type RoutingScene = {
  nodes: Node[];
  clearance: number;
  obstacles: { nodeId: string; rect: Rect }[];
  obstacleRects: Rect[];
  obstacleByNodeId: Map<string, Rect>;
  obstacleNodeByRect: Map<Rect, string>;
  obstacleIndex: RectIndex;
};

export const createRoutingScene = (nodes: Node[], obstacleClearance = HALF_GRID): RoutingScene => {
  const clearance = Math.max(HALF_GRID, finite(obstacleClearance));
  const obstacles = nodes.map(node => ({ nodeId: node.id, rect: cableObstacleRect(node, clearance) }));
  const obstacleRects = obstacles.map(obstacle => obstacle.rect);
  return {
    nodes,
    clearance,
    obstacles,
    obstacleRects,
    obstacleByNodeId: new Map(obstacles.map(obstacle => [obstacle.nodeId, obstacle.rect])),
    obstacleNodeByRect: new Map(obstacles.map(obstacle => [obstacle.rect, obstacle.nodeId])),
    obstacleIndex: new RectIndex(obstacleRects),
  };
};

/** Routes against a reusable obstacle scene with the two-phase router (see router.ts). */
export const routeEdgesInScene = (edges: EdgeRouteInput[], scene: RoutingScene, options: RouteEdgesOptions = {}): RoutedEdge[] => routeCables(edges, scene, {
  portMargin: Math.max(0, finite(options.portMargin ?? PORT_MARGIN)),
  laneSpacing: Math.max(1, finite(options.laneSpacing ?? CABLE_LANE_SPACING)),
  // Signal families sit a full grid apart (3 lanes); a family packs at one lane.
  categorySpacing: Math.max(1, finite(options.laneSpacing ?? CABLE_LANE_SPACING)) * 3,
  bendPenalty: GRID * 2,
  maxExpansions: 400_000,
  // Negotiation stops once no channel overflows, so ordinary diagrams take
  // one round; only saturated scenes use the rest (about 20% fewer overlaps
  // at 2,000 cables, for roughly 0.8 s more in the worker).
  congestionIterations: 4,
  stats: options.stats,
});

/** Two-phase orthogonal channel-lattice router (Phase 1 A* + negotiated congestion, Phase 2 nudging). */
export const routeEdges = (edges: EdgeRouteInput[], nodes: Node[], options: RouteEdgesOptions = {}): RoutedEdge[] => {
  const scene = createRoutingScene(nodes, options.obstacleClearance);
  return routeEdgesInScene(edges, scene, options);
};

export const cablePoints = (a: XY, b: XY, nodes: Node[] = [], offset = 0, from: PortSide = 'output', to: PortSide = 'input'): XY[] => {
  const sourceNode = nodes.find(node => {
    const rect = nodeRect(node);
    return (a.x === rect.x || a.x === rect.x + rect.w) && a.y >= rect.y && a.y <= rect.y + rect.h || (a.y === rect.y || a.y === rect.y + rect.h) && a.x >= rect.x && a.x <= rect.x + rect.w;
  });
  const targetNode = nodes.find(node => {
    const rect = nodeRect(node);
    return (b.x === rect.x || b.x === rect.x + rect.w) && b.y >= rect.y && b.y <= rect.y + rect.h || (b.y === rect.y || b.y === rect.y + rect.h) && b.x >= rect.x && b.x <= rect.x + rect.w;
  });
  return routeOrthogonalConnection(a, b, { sourceSide: from, targetSide: to, portMargin: PORT_MARGIN + offset, sourceBounds: sourceNode ? nodeRect(sourceNode) : undefined, targetBounds: targetNode ? nodeRect(targetNode) : undefined });
};
export const straightPath = (a: XY, b: XY, nodes: Node[] = [], offset = 0, from: PortSide = 'output', to: PortSide = 'input'): string => pointsToSvgPath(cablePoints(a, b, nodes, offset, from, to));
