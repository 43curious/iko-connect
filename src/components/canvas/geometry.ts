import type { Node, Port, XY } from '../../types/graph';
import { CABLE_CATEGORIES, CABLE_CATEGORY_SPACING, cableLaneSpacing } from '../../graph/cableCategories';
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
const switchFace = (port: Port): PortFace => port.signalType === 'ethernet' || port.position === 'bottom' ? 'south' : 'north';
const switchRailSize = (node: Node) => Math.max(1, ...(['north', 'south'] as const).map(face => node.ports.filter(port => switchFace(port) === face).length));
const railNodeWidth = (ports: number, pitch: number) => {
  const span = Math.max(0, ports - 1) * pitch, minimum = Math.max(NODE_WIDTH, (ports + 1) * pitch);
  return span + Math.ceil((minimum - span) / GRID) * GRID;
};
export const nodeWidth = (node: Node) => {
  const ethernet = node.ports.filter(port => isEthernetRail(node, port)).length, pitch = ethernetPortPitch(node);
  return isEthernetSwitch(node) ? railNodeWidth(switchRailSize(node), pitch) : ethernet ? railNodeWidth(ethernet, pitch) : NODE_WIDTH;
};
export const portDirection = (node: Node, port: Port): PortFace => isEthernetSwitch(node) ? switchFace(port) : isEthernetRail(node, port) ? 'south' : portSide(port) === 'input' ? 'west' : 'east';
export const nodeHeight = (node: Node) => {
  const ethernet = node.ports.some(port => isEthernetRail(node, port)), sidePorts = node.ports.filter(port => !isEthernetRail(node, port));
  if (isEthernetSwitch(node)) {
    const rails = Number(node.ports.some(port => switchFace(port) === 'north')) + Number(node.ports.some(port => switchFace(port) === 'south'));
    return Math.max(100, ethernetLabelDepth(node) * Math.max(1, rails) + 40);
  }
  if (isSinglePortNode(node) && !ethernet) return GRID * 2;
  return snapToGrid(HEADER_HEIGHT + 18 + Math.max(sideHeight(sidePorts.filter(port => portSide(port) === 'input')), sideHeight(sidePorts.filter(port => portSide(port) === 'output')))) + (ethernet ? ethernetLabelDepth(node) : 0);
};
export const switchNameStripeY = (node: Node): number => {
  const top = node.ports.some(port => switchFace(port) === 'north'), bottom = node.ports.some(port => switchFace(port) === 'south');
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
const leadPoint = (point: XY, side: PortSide, margin: number): XY => {
  if (side === 'north') return { x: point.x, y: point.y - margin };
  if (side === 'south') return { x: point.x, y: point.y + margin };
  return { x: point.x + (side === 'input' || side === 'west' ? -margin : margin), y: point.y };
};
const followsFace = (from: XY, to: XY, side: PortSide) => {
  const outward = leadPoint(from, side, 1);
  return axis(side) === 'H' ? from.y === to.y && (to.x - from.x) * (outward.x - from.x) > 0
    : from.x === to.x && (to.y - from.y) * (outward.y - from.y) > 0;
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
export const pointsToHV = pointsToSvgPath;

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

const routeCost = (sourceLead: XY, targetLead: XY, laneY: number) => Math.abs(sourceLead.y - laneY) + Math.abs(sourceLead.x - targetLead.x) + Math.abs(targetLead.y - laneY);
const pathLength = (points: XY[]) => points.slice(1).reduce((sum, point, i) => sum + Math.abs(point.x - points[i].x) + Math.abs(point.y - points[i].y), 0);
const bendCount = (points: XY[]) => points.slice(1, -1).filter((point, i) => (points[i].x === point.x) !== (point.x === points[i + 2].x)).length;

/** Deterministic ConnectCAD-style schematic routing. It intentionally does not inspect unrelated devices. */
export const routeOrthogonalConnection = (rawSource: XY, rawTarget: XY, options: OrthogonalRouteOptions = {}): XY[] => {
  const source = validPoint(rawSource), target = validPoint(rawTarget);
  if (samePoint(source, target)) return [source];
  const sourceSide = options.sourceSide ?? 'output', targetSide = options.targetSide ?? 'input';
  const margin = Math.max(0, finite(options.portMargin ?? PORT_MARGIN));
  const laneOffset = finite(options.laneOffset ?? 0);
  const sourceLead = leadPoint(source, sourceSide, margin), targetLead = leadPoint(target, targetSide, margin);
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
export type RoutedEdge = { id: string; status: 'routed' | 'unroutable'; points: XY[]; path: string; crossings: CableCrossing[] };
export type OccupiedRoute = { edge: EdgeRouteInput; points: XY[] };
export type RouteEdgesOptions = {
  portMargin?: number;
  laneSpacing?: number;
  /** @deprecated routeEdges always uses ROUTING_PITCH. */
  gridSize?: number;
  backRouteClearance?: number;
  stub?: number;
  laneGap?: number;
  obstacleClearance?: number;
  ripUpIterations?: number;
  /** Already-routed cables that participate in occupancy but are not rerouted. */
  occupiedRoutes?: OccupiedRoute[];
  stats?: RoutingStats;
};

/** Optional per-request counters; never influences routing decisions. */
export type RoutingStats = {
  searches: number;
  envelopes: number;
  expandedStates: number;
  peakQueue: number;
  obstacleQueries: number;
  occupancyQueries: number;
  directRoutes: number;
  quickRoutes: number;
  sparseSearches: number;
  denseFallbacks: number;
  noCrossMs: number;
  crossingMs: number;
  envelopeMs: number[];
  edgeMs: Record<string, number>;
  passMs: number[];
};
export const createRoutingStats = (): RoutingStats => ({
  searches: 0, envelopes: 0, expandedStates: 0, peakQueue: 0, obstacleQueries: 0, occupancyQueries: 0,
  directRoutes: 0, quickRoutes: 0, sparseSearches: 0, denseFallbacks: 0,
  noCrossMs: 0, crossingMs: 0, envelopeMs: [0, 0, 0], edgeMs: Object.create(null), passMs: [],
});

export type OrthogonalSegment = { a: XY; b: XY };
export type SegmentRelation = 'none' | 'touch' | 'crossing' | 'overlap' | 'too-close';
type CableSegment = OrthogonalSegment & { edge: EdgeRouteInput; index: number };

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

// Application cables have categories; retain legacy unclassified fixture geometry.
// Adjacent legs of the same manual route are not separate crowded cables.
const cableRelation = (first: CableSegment, second: CableSegment, spacing: number) => segmentRelation(first, second, spacing,
  first.edge.id !== second.edge.id && (first.edge.category || second.edge.category) ? spacing : 0);

const cableSegments = (points: XY[], edge: EdgeRouteInput): CableSegment[] => points.slice(1).flatMap((b, i) => samePoint(points[i], b) ? [] : [{ a: points[i], b, edge, index: i }]);
const segmentHitsRect = ({ a, b }: OrthogonalSegment, rect: Rect) => a.x === b.x
  ? a.x > rect.x && a.x < rect.x + rect.w && Math.max(a.y, b.y) > rect.y && Math.min(a.y, b.y) < rect.y + rect.h
  : a.y > rect.y && a.y < rect.y + rect.h && Math.max(a.x, b.x) > rect.x && Math.min(a.x, b.x) < rect.x + rect.w;
export const orthogonalPathHitsRect = (points: XY[], rect: Rect) => points.slice(1).some((point, i) => segmentHitsRect({ a: points[i], b: point }, rect));
const pointInsideRect = (point: XY, rect: Rect) => point.x > rect.x && point.x < rect.x + rect.w && point.y > rect.y && point.y < rect.y + rect.h;
const sharedAttachment = (a: CableSegment, b: CableSegment, margin: number) => {
  const overlap = a.a.x === a.b.x && b.a.x === b.b.x && a.a.x === b.a.x
    ? Math.max(0, intervalOverlap(a.a.y, a.b.y, b.a.y, b.b.y))
    : a.a.y === a.b.y && b.a.y === b.b.y && a.a.y === b.a.y ? Math.max(0, intervalOverlap(a.a.x, a.b.x, b.a.x, b.b.x)) : 0;
  return overlap <= margin + ROUTING_PITCH && (samePoint(a.edge.source, b.edge.source) && pointOnSegment(a, a.edge.source) && pointOnSegment(b, b.edge.source)
    || samePoint(a.edge.target, b.edge.target) && pointOnSegment(a, a.edge.target) && pointOnSegment(b, b.edge.target));
};

/** Track-indexed occupancy used by A* and rebuilt during deterministic rip-up passes. */
const OCCUPANCY_BUCKET = ROUTING_PITCH * 8;
class TrackOccupancy {
  readonly segments: CableSegment[] = [];
  private readonly buckets = new Map<string, CableSegment[]>();

  addAll(segments: CableSegment[]) {
    for (const segment of segments) {
      this.segments.push(segment);
      for (let x = Math.floor(Math.min(segment.a.x, segment.b.x) / OCCUPANCY_BUCKET); x <= Math.floor(Math.max(segment.a.x, segment.b.x) / OCCUPANCY_BUCKET); x++) for (let y = Math.floor(Math.min(segment.a.y, segment.b.y) / OCCUPANCY_BUCKET); y <= Math.floor(Math.max(segment.a.y, segment.b.y) / OCCUPANCY_BUCKET); y++) {
        const key = `${x},${y}`, bucket = this.buckets.get(key) ?? [];
        bucket.push(segment);
        this.buckets.set(key, bucket);
      }
    }
  }

  nearby(segment: OrthogonalSegment, spacing: number): CableSegment[] {
    if (!this.segments.length) return [];
    const found = new Set<CableSegment>();
    for (let x = Math.floor((Math.min(segment.a.x, segment.b.x) - spacing) / OCCUPANCY_BUCKET); x <= Math.floor((Math.max(segment.a.x, segment.b.x) + spacing) / OCCUPANCY_BUCKET); x++) for (let y = Math.floor((Math.min(segment.a.y, segment.b.y) - spacing) / OCCUPANCY_BUCKET); y <= Math.floor((Math.max(segment.a.y, segment.b.y) + spacing) / OCCUPANCY_BUCKET); y++) {
      for (const occupied of this.buckets.get(`${x},${y}`) ?? []) found.add(occupied);
    }
    return [...found];
  }
}

class RectIndex {
  private readonly buckets = new Map<string, Rect[]>();
  constructor(rects: Rect[]) {
    for (const rect of rects) for (let x = Math.floor(rect.x / OCCUPANCY_BUCKET); x <= Math.floor((rect.x + rect.w) / OCCUPANCY_BUCKET); x++) for (let y = Math.floor(rect.y / OCCUPANCY_BUCKET); y <= Math.floor((rect.y + rect.h) / OCCUPANCY_BUCKET); y++) {
      const key = `${x},${y}`, bucket = this.buckets.get(key) ?? [];
      bucket.push(rect);
      this.buckets.set(key, bucket);
    }
  }
  nearby(segment: OrthogonalSegment) {
    if (!this.buckets.size) return [];
    const found = new Set<Rect>();
    for (let x = Math.floor(Math.min(segment.a.x, segment.b.x) / OCCUPANCY_BUCKET); x <= Math.floor(Math.max(segment.a.x, segment.b.x) / OCCUPANCY_BUCKET); x++) for (let y = Math.floor(Math.min(segment.a.y, segment.b.y) / OCCUPANCY_BUCKET); y <= Math.floor(Math.max(segment.a.y, segment.b.y) / OCCUPANCY_BUCKET); y++) {
      for (const rect of this.buckets.get(`${x},${y}`) ?? []) found.add(rect);
    }
    return [...found];
  }
  hits(segment: OrthogonalSegment) {
    return this.nearby(segment).some(rect => segmentHitsRect(segment, rect));
  }
}

type Direction = 'H' | 'V' | 'N';
type SearchState = {
  x: number;
  y: number;
  direction: Direction;
  length: number;
  bends: number;
  crossings: number;
  estimate: number;
  /** Forces a route to clear a crossed cable before it may turn. */
  crossingClearance: number;
  /** Minimum straight run between bends, including non-grid terminal tracks. */
  turnClearance: number;
  previous?: SearchState;
};
class MinHeap {
  private values: SearchState[] = [];
  constructor(private readonly compare: (a: SearchState, b: SearchState) => number) {}
  get size() { return this.values.length; }
  push(value: SearchState) {
    const values = this.values;
    values.push(value);
    for (let i = values.length - 1; i > 0;) {
      const parent = Math.floor((i - 1) / 2);
      if (this.compare(values[parent], values[i]) <= 0) break;
      [values[parent], values[i]] = [values[i], values[parent]];
      i = parent;
    }
  }
  pop(): SearchState {
    const first = this.values[0], last = this.values.pop()!;
    if (this.values.length) {
      this.values[0] = last;
      for (let i = 0;;) {
        const left = i * 2 + 1, right = left + 1;
        let smallest = i;
        if (left < this.values.length && this.compare(this.values[left], this.values[smallest]) < 0) smallest = left;
        if (right < this.values.length && this.compare(this.values[right], this.values[smallest]) < 0) smallest = right;
        if (smallest === i) break;
        [this.values[i], this.values[smallest]] = [this.values[smallest], this.values[i]];
        i = smallest;
      }
    }
    return first;
  }
}

export const outwardLead = (point: XY, side: PortSide, margin: number, obstacle?: Rect): XY => {
  if (side === 'north') return { x: point.x, y: Math.floor(Math.min(point.y - margin, obstacle?.y ?? Infinity) / ROUTING_PITCH) * ROUTING_PITCH };
  if (side === 'south') return { x: point.x, y: Math.ceil(Math.max(point.y + margin, obstacle ? obstacle.y + obstacle.h : -Infinity) / ROUTING_PITCH) * ROUTING_PITCH };
  if (side === 'input' || side === 'west') return { x: Math.floor(Math.min(point.x - margin, obstacle?.x ?? Infinity) / ROUTING_PITCH) * ROUTING_PITCH, y: point.y };
  return { x: Math.ceil(Math.max(point.x + margin, obstacle ? obstacle.x + obstacle.w : -Infinity) / ROUTING_PITCH) * ROUTING_PITCH, y: point.y };
};
const crossingPoint = (a: OrthogonalSegment, b: OrthogonalSegment): XY => a.a.x === a.b.x ? { x: a.a.x, y: b.a.y } : { x: b.a.x, y: a.a.y };
const routingRelation = (candidate: CableSegment, occupied: CableSegment, spacing: number): SegmentRelation => {
  const relation = cableRelation(candidate, occupied, spacing);
  if (relation !== 'touch' || (candidate.a.x === candidate.b.x) === (occupied.a.x === occupied.b.x)) return relation;
  const point = crossingPoint(candidate, occupied);
  return !samePoint(point, occupied.a) && !samePoint(point, occupied.b) ? 'crossing' : relation;
};
const distanceToSegment = (point: XY, segment: OrthogonalSegment) => Math.min(
  Math.abs(point.x - segment.a.x) + Math.abs(point.y - segment.a.y),
  Math.abs(point.x - segment.b.x) + Math.abs(point.y - segment.b.y),
);
const nearSharedTerminal = (candidate: CableSegment, occupied: CableSegment, margin: number, extra = ROUTING_PITCH * 2) => {
  const sourceDistance = distanceToSegment(candidate.edge.source, candidate), targetDistance = distanceToSegment(candidate.edge.target, candidate);
  const nearEscape = (distance: number) => distance === 0 || distance >= margin && distance <= margin + extra;
  return samePoint(candidate.edge.source, occupied.edge.source) && nearEscape(sourceDistance)
    || samePoint(candidate.edge.target, occupied.edge.target) && nearEscape(targetDistance);
};
const relationBlocked = (relation: SegmentRelation, candidate: CableSegment, occupied: CableSegment, margin: number, allowCrossings: boolean) => {
  if (relation === 'none') return false;
  if (relation === 'crossing') return !allowCrossings;
  if (relation === 'touch') return candidate.edge.id !== occupied.edge.id && !nearSharedTerminal(candidate, occupied, margin, ROUTING_PITCH);
  if (relation === 'too-close' && nearSharedTerminal(candidate, occupied, margin)) {
    const candidateVertical = candidate.a.x === candidate.b.x, occupiedVertical = occupied.a.x === occupied.b.x;
    const sameTrack = candidateVertical === occupiedVertical && (candidateVertical ? candidate.a.x === occupied.a.x : candidate.a.y === occupied.a.y);
    if (sameTrack) return false; // permits fan-out immediately after a shared escape, never parallel lane crowding
    const sharedStem = samePoint(candidate.edge.source, occupied.edge.source) && pointOnSegment(occupied, candidate.edge.source)
      || samePoint(candidate.edge.target, occupied.edge.target) && pointOnSegment(occupied, candidate.edge.target);
    if (candidateVertical !== occupiedVertical && sharedStem) return false;
  }
  if (sharedAttachment(candidate, occupied, margin)) return false;
  return true;
};

const coordinates = (minimum: number, maximum: number, extras: number[]) => {
  const values = new Set(extras.filter(value => value >= minimum && value <= maximum));
  for (let value = Math.floor(minimum / ROUTING_PITCH) * ROUTING_PITCH; value <= maximum; value += ROUTING_PITCH) values.add(value);
  return [...values].sort((a, b) => a - b);
};

/** Sparse rectilinear graph: only terminals, obstacle boundaries and cable-clearance tracks. */
const sparseCoordinates = (minimum: number, maximum: number, terminals: number[], constraints: number[], spacing: number) => {
  const values = new Set(terminals);
  const clearance = Math.max(ROUTING_PITCH, Math.ceil(spacing / ROUTING_PITCH) * ROUTING_PITCH);
  for (const value of [minimum, maximum, ...terminals, ...constraints]) {
    const below = Math.floor(value / ROUTING_PITCH) * ROUTING_PITCH, above = Math.ceil(value / ROUTING_PITCH) * ROUTING_PITCH;
    for (const coordinate of [below - clearance, below, above, above + clearance]) {
      if (coordinate >= minimum && coordinate <= maximum) values.add(coordinate);
    }
  }
  return [...values].sort((a, b) => a - b);
};

/** Cheap Manhattan-optimal L/Z candidates; final rendered geometry is validated by routeOneEdge. */
const quickPath = (start: XY, target: XY, edge: EdgeRouteInput, context: RouteContext, occupancy: TrackOccupancy): XY[] | undefined => {
  if (edge.waypoints?.length || occupancy.segments.some(occupied => occupied.edge.id !== edge.id
    && (samePoint(edge.source, occupied.edge.source) || samePoint(edge.target, occupied.edge.target)))) return;
  const midX = snapValue((start.x + target.x) / 2, ROUTING_PITCH), midY = snapValue((start.y + target.y) / 2, ROUTING_PITCH);
  const candidates = [
    [start, { x: target.x, y: start.y }, target],
    [start, { x: start.x, y: target.y }, target],
    [start, { x: midX, y: start.y }, { x: midX, y: target.y }, target],
    [start, { x: start.x, y: midY }, { x: target.x, y: midY }, target],
  ];
  for (const candidate of candidates) {
    const points = simplifyOrthogonalPoints(candidate);
    if (pathLength(points) !== Math.abs(start.x - target.x) + Math.abs(start.y - target.y)) continue;
    const joined = simplifyOrthogonalPoints([validPoint(edge.source), ...points, validPoint(edge.target)]);
    if (joined.length < 2 || !followsFace(joined[0], joined[1], edge.sourceSide ?? 'output')
      || !followsFace(joined.at(-1)!, joined.at(-2)!, edge.targetSide ?? 'input')) continue;
    if (cableSegments(points, edge).every(segment => !context.obstacleIndex.hits(segment)
      && !occupancy.nearby(segment, context.channelSpacing).some(occupied => occupied.edge.id !== edge.id
        && relationBlocked(cableRelation(segment, occupied, cableLaneSpacing(edge, occupied.edge, context.spacing)), segment, occupied, context.margin, false)))) return points;
  }
};

const findGridPath = (
  start: XY,
  target: XY,
  edge: EdgeRouteInput,
  scene: RouteContext,
  occupancy: TrackOccupancy,
  localSegments: CableSegment[],
  spacing: number,
  margin: number,
  allowCrossings: boolean,
  cache: Map<string, { obstacle: boolean; occupied: CableSegment[] }>,
  stats?: RoutingStats,
  denseOnly = false,
): XY[] | undefined => {
  if (samePoint(start, target)) return [start];
  const started = stats ? performance.now() : 0;
  const bendPenalty = edge.category ? GRID : 0;
  if (stats) stats.searches++;
  const done = (result: XY[] | undefined) => {
    if (stats) stats[allowCrossings ? 'crossingMs' : 'noCrossMs'] += performance.now() - started;
    return result;
  };
  const near = (a: XY, b: XY, radius: number) => Math.max(a.x, b.x) >= Math.min(start.x, target.x) - radius
    && Math.min(a.x, b.x) <= Math.max(start.x, target.x) + radius
    && Math.max(a.y, b.y) >= Math.min(start.y, target.y) - radius
    && Math.min(a.y, b.y) <= Math.max(start.y, target.y) + radius;
  const insideObstacle = (point: XY) => scene.obstacleIndex.nearby({ a: point, b: point }).some(rect => pointInsideRect(point, rect));
  if (insideObstacle(start) || insideObstacle(target)) return done(undefined);
  const endpointBlocked = (point: XY) => occupancy.nearby({ a: point, b: point }, scene.channelSpacing).some(occupied =>
    (pointOnSegment(occupied, point) || (edge.category || occupied.edge.category)
      && cableRelation({ a: point, b: point, edge, index: -1 }, occupied, cableLaneSpacing(edge, occupied.edge, spacing)) === 'too-close')
    && !samePoint(edge.source, occupied.edge.source) && !samePoint(edge.target, occupied.edge.target));
  // A waypoint or lead occupying another cable cannot be reached with the
  // required post-crossing clearance, regardless of the search envelope.
  if (endpointBlocked(start) || endpointBlocked(target)) return done(undefined);
  const sharedSource = occupancy.segments.some(segment => segment.edge.id !== edge.id && samePoint(segment.edge.source, edge.source));
  const sharedTarget = occupancy.segments.some(segment => segment.edge.id !== edge.id && samePoint(segment.edge.target, edge.target));
  const sourceFace = edge.sourceSide ?? 'output', targetFace = edge.targetSide ?? 'input';
  const startsAtSource = samePoint(start, edge.source) || localSegments.some(segment => samePoint(segment.a, edge.source) && samePoint(segment.b, start));
  const endsAtTarget = samePoint(target, edge.target) || localSegments.some(segment => samePoint(segment.b, edge.target) && samePoint(segment.a, target));
  // Start local; widen to the old neighbourhood, then the whole scene so long
  // detours are not rejected by an arbitrary locality ceiling. Collision checks
  // always use the complete scene, even in the smallest envelope.
  const seenEnvelopes = new Set<string>();
  for (const [envelope, radius] of [PORT_MARGIN * 2, 2000, Infinity].entries()) {
    const obstacles = scene.obstacleRects.filter(rect => near({ x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y + rect.h }, radius));
    const occupied = [...occupancy.segments, ...localSegments].filter(segment => near(segment.a, segment.b, radius));
    const allX = [start.x, target.x, ...obstacles.flatMap(rect => [rect.x, rect.x + rect.w]), ...occupied.flatMap(segment => [segment.a.x, segment.b.x])];
    const allY = [start.y, target.y, ...obstacles.flatMap(rect => [rect.y, rect.y + rect.h]), ...occupied.flatMap(segment => [segment.a.y, segment.b.y])];
    const padding = Math.max(PORT_MARGIN * 2, ROUTING_PITCH * (8 + Math.ceil(Math.sqrt(obstacles.length * 4 + occupied.length * 4)))) * (envelope ? 3 : 1);
    const minX = Math.min(...allX) - padding, maxX = Math.max(...allX) + padding;
    const minY = Math.min(...allY) - padding, maxY = Math.max(...allY) + padding;
    const key = `${minX},${maxX},${minY},${maxY}:${obstacles.length}:${occupied.length}`;
    if (seenEnvelopes.has(key)) continue;
    seenEnvelopes.add(key);
    const cells = Math.ceil((maxX - minX) / ROUTING_PITCH + 3) * Math.ceil((maxY - minY) / ROUTING_PITCH + 3);
    // ponytail: bounded dense fallback; refine sparse tracks if exotic geometry
    // needs a finer search in an envelope larger than 65536 cells.
    if (denseOnly && cells > 65_536) continue;
    const sparse = !denseOnly && cells > 16_384;
    if (stats) { stats.envelopes++; if (sparse) stats.sparseSearches++; }
    const envelopeStart = stats ? performance.now() : 0;
    const finishEnvelope = () => { if (stats) stats.envelopeMs[envelope] += performance.now() - envelopeStart; };
    const xs = sparse ? sparseCoordinates(minX, maxX, [start.x, target.x], allX, scene.channelSpacing) : coordinates(minX, maxX, [start.x, target.x]);
    const ys = sparse ? sparseCoordinates(minY, maxY, [start.y, target.y], allY, scene.channelSpacing) : coordinates(minY, maxY, [start.y, target.y]);
    const xIndex = new Map(xs.map((value, i) => [value, i])), yIndex = new Map(ys.map((value, i) => [value, i]));
    const startX = xIndex.get(start.x)!, startY = yIndex.get(start.y)!;
    const targetX = xIndex.get(target.x)!, targetY = yIndex.get(target.y)!;
    // On equal f-cost, prefer the state furthest along the route. Using smaller g here
    // floods the entire Manhattan rectangle before reaching the target.
    const heap = new MinHeap((a, b) => (allowCrossings ? a.crossings - b.crossings : 0) || a.estimate - b.estimate || a.bends - b.bends || b.length - a.length || a.y - b.y || a.x - b.x || a.direction.localeCompare(b.direction));
    const initial: SearchState = { x: startX, y: startY, direction: 'N', length: 0, bends: 0, crossings: 0, estimate: Math.abs(start.x - target.x) + Math.abs(start.y - target.y), crossingClearance: 0, turnClearance: 0 };
    heap.push(initial);
    const stateKey = (x: number, y: number, direction: Direction, crossingClearance: number, turnClearance: number) => {
      const position = (y * xs.length + x) * 3 + (direction === 'N' ? 0 : direction === 'H' ? 1 : 2);
      // Non-grid terminal coordinates can leave different partial clearances.
      return crossingClearance || turnClearance ? `${position}:${crossingClearance}:${turnClearance}` : position;
    };
    const best = new Map<number | string, { length: number; bends: number; crossings: number }>([[stateKey(startX, startY, 'N', 0, 0), { length: 0, bends: 0, crossings: 0 }]]);

    while (heap.size) {
      const current = heap.pop(), currentPoint = { x: xs[current.x], y: ys[current.y] };
      const known = best.get(stateKey(current.x, current.y, current.direction, current.crossingClearance, current.turnClearance));
      if (!known || known.length !== current.length || known.bends !== current.bends || known.crossings !== current.crossings) continue;
      if (stats) stats.expandedStates++;
      if (current.x === targetX && current.y === targetY && current.crossingClearance === 0
        && !(endsAtTarget && !samePoint(target, edge.target) && current.direction !== axis(targetFace) && current.turnClearance > 0)) {
        const path: XY[] = [];
        for (let item: SearchState | undefined = current; item; item = item.previous) path.push({ x: xs[item.x], y: ys[item.y] });
        finishEnvelope();
        return done(simplifyOrthogonalPoints(path.reverse()));
      }
      const neighbours: [number, number, Direction][] = [[current.x + 1, current.y, 'H'], [current.x, current.y + 1, 'V'], [current.x - 1, current.y, 'H'], [current.x, current.y - 1, 'V']];
      for (const [nextX, nextY, direction] of neighbours) {
        if (nextX < 0 || nextX >= xs.length || nextY < 0 || nextY >= ys.length) continue;
        // A crossing must remain a straight run until it has cleared the other
        // cable. Without this constraint A* can turn on the intersection and
        // create a visually merged T-junction.
        if ((current.crossingClearance > 0 || current.turnClearance > 0) && direction !== current.direction) continue;
        const nextPoint = { x: xs[nextX], y: ys[nextY] }, rawSegment = { a: currentPoint, b: nextPoint };
        // Never reverse onto an escape: simplification could erase the lead and
        // leave/approach a unique connector on the wrong face.
        if (!sharedSource && startsAtSource && current.previous == null
          && (samePoint(start, edge.source) && direction !== axis(sourceFace)
            || direction === axis(sourceFace) && !followsFace(currentPoint, nextPoint, sourceFace))) continue;
        if (!sharedTarget && endsAtTarget && nextX === targetX && nextY === targetY
          && (samePoint(target, edge.target) && direction !== axis(targetFace)
            || direction === axis(targetFace) && !followsFace(nextPoint, currentPoint, targetFace))) continue;
        const stepKey = cache.size < 20_000
          ? `${Math.min(currentPoint.x, nextPoint.x)},${Math.min(currentPoint.y, nextPoint.y)},${Math.max(currentPoint.x, nextPoint.x)},${Math.max(currentPoint.y, nextPoint.y)}` : undefined;
        let collisions = stepKey ? cache.get(stepKey) : undefined;
        if (!collisions) {
          if (stats) stats.obstacleQueries++;
          const obstacle = scene.obstacleIndex.hits(rawSegment);
          if (stats && !obstacle) stats.occupancyQueries++;
          collisions = { obstacle, occupied: obstacle ? [] : occupancy.nearby(rawSegment, scene.channelSpacing) };
          if (stepKey) cache.set(stepKey, collisions);
        }
        if (collisions.obstacle) continue;
        const candidate: CableSegment = { ...rawSegment, edge, index: -1 };
        const step = Math.abs(nextPoint.x - currentPoint.x) + Math.abs(nextPoint.y - currentPoint.y);
        let blocked = false, addedCrossings = 0, crossingClearance = Math.max(0, current.crossingClearance - step);
        const checkBlocker = (occupied: CableSegment) => {
          const pairSpacing = cableLaneSpacing(edge, occupied.edge, spacing);
          const relation = routingRelation(candidate, occupied, pairSpacing);
          const point = relation === 'crossing' ? crossingPoint(candidate, occupied) : undefined;
          const leavingCrossing = current.crossingClearance > 0 && point && samePoint(point, candidate.a) && direction === current.direction;
          if (!leavingCrossing && relationBlocked(relation, candidate, occupied, margin, allowCrossings)) blocked = true;
          else if (relation === 'crossing' && !leavingCrossing) {
            addedCrossings++;
            // Sparse arcs can cross a cable between vertices, not just at b.
            if (point) crossingClearance = Math.max(crossingClearance, pairSpacing - Math.abs(nextPoint.x - point.x) - Math.abs(nextPoint.y - point.y));
          }
        };
        for (const occupied of collisions.occupied) {
          if (occupied.edge.id !== edge.id) checkBlocker(occupied);
          if (blocked) break;
        }
        if (!blocked) for (const occupied of localSegments) { checkBlocker(occupied); if (blocked) break; }
        if (blocked) continue;
        const turning = current.direction !== 'N' && current.direction !== direction;
        const turnClearance = Math.max(0, (turning ? spacing : current.turnClearance) - step);
        const nextLength = current.length + step, nextBends = current.bends + Number(turning);
        const nextCrossings = current.crossings + addedCrossings;
        const key = stateKey(nextX, nextY, direction, crossingClearance, turnClearance), previousBest = best.get(key);
        const nextCost = nextLength + bendPenalty * nextBends;
        const previousCost = previousBest ? previousBest.length + bendPenalty * previousBest.bends : Infinity;
        if (previousBest && (previousBest.crossings < nextCrossings || previousBest.crossings === nextCrossings && (previousCost < nextCost || previousCost === nextCost && previousBest.bends <= nextBends))) continue;
        best.set(key, { length: nextLength, bends: nextBends, crossings: nextCrossings });
        heap.push({ x: nextX, y: nextY, direction, length: nextLength, bends: nextBends, crossings: nextCrossings, estimate: nextCost + Math.abs(nextPoint.x - target.x) + Math.abs(nextPoint.y - target.y), crossingClearance, turnClearance, previous: current });
        if (stats) stats.peakQueue = Math.max(stats.peakQueue, heap.size);
      }
    }
    finishEnvelope();
  }
  return done(undefined);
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

type RouteContext = RoutingScene & { spacing: number; channelSpacing: number; margin: number; stats?: RoutingStats };
const pathIsClear = (points: XY[], edge: EdgeRouteInput, occupancy: TrackOccupancy, context: RouteContext, allowCrossings: boolean) => {
  const segments = cableSegments(points, edge), last = segments.at(-1);
  if (!segments.length || !isOrthogonalPath(points)) return false;
  const hitsComponent = segments.some(segment => context.obstacleIndex.nearby(segment).some(rect => {
    const nodeId = context.obstacleNodeByRect.get(rect);
    const escape = nodeId === edge.sourceNodeId && segment.index === 0 || nodeId === edge.targetNodeId && segment === last;
    return !escape && segmentHitsRect(segment, rect);
  }));
  const hitsCable = segments.some(segment => occupancy.nearby(segment, context.channelSpacing).some(occupied => occupied.edge.id !== edge.id
    && relationBlocked(cableRelation(segment, occupied, cableLaneSpacing(edge, occupied.edge, context.spacing)), segment, occupied, context.margin, allowCrossings)));
  // ponytail: quadratic over bends; index this if waypoint-heavy routes dominate.
  const hitsSelf = !samePoint(edge.source, edge.target) && segments.some((segment, i) => segments.slice(i + 2)
    .some(other => cableRelation(segment, other, context.spacing) !== 'none'));
  return !hitsComponent && !hitsCable && !hitsSelf;
};

/** Plan a whole corridor together, never accepting a partially clear bundle. */
const bundlePaths = (members: EdgeRouteInput[], occupancy: TrackOccupancy, context: RouteContext): Map<string, XY[]> => {
  const edges = [...members].sort((a, b) => a.source.y - b.source.y || a.target.y - b.target.y || a.id.localeCompare(b.id));
  const first = edges[0];
  const start = outwardLead(first.source, first.sourceSide ?? 'output', context.margin, context.obstacleByNodeId.get(first.sourceNodeId));
  const target = outwardLead(first.target, first.targetSide ?? 'input', context.margin, context.obstacleByNodeId.get(first.targetNodeId));
  let span = 0;
  const offsets = edges.map((edge, i) => span += i ? Math.max(ROUTING_PITCH, cableLaneSpacing(edges[i - 1], edge, context.spacing)) : 0);
  const candidates: XY[][][] = [];
  if (target.x - start.x >= span) {
    const left = start.x + Math.floor((target.x - start.x - span) / (2 * ROUTING_PITCH)) * ROUTING_PITCH;
    candidates.push(edges.map((edge, i) => {
      const x = left + (edge.target.y >= edge.source.y ? span - offsets[i] : offsets[i]);
      return simplifyOrthogonalPoints([edge.source, { x, y: edge.source.y }, { x, y: edge.target.y }, edge.target]);
    }));
  }
  const minX = Math.min(start.x, target.x), maxX = Math.max(start.x, target.x);
  const ys = edges.flatMap(edge => [edge.source.y, edge.target.y]), minY = Math.min(...ys), maxY = Math.max(...ys);
  const blockers = context.obstacleRects.filter(rect => rect.x < maxX && rect.x + rect.w > minX && rect.y < maxY && rect.y + rect.h > minY);
  const nearby = occupancy.segments.filter(segment => Math.min(segment.a.x, segment.b.x) < maxX && Math.max(segment.a.x, segment.b.x) > minX
    && Math.min(segment.a.y, segment.b.y) <= maxY + span + context.margin * 2 && Math.max(segment.a.y, segment.b.y) >= minY - span - context.margin * 2);
  const top = Math.floor((Math.min(minY, ...blockers.map(rect => rect.y), ...nearby.flatMap(segment => [segment.a.y, segment.b.y])) - context.channelSpacing) / ROUTING_PITCH) * ROUTING_PITCH;
  const bottom = Math.ceil((Math.max(maxY, ...blockers.map(rect => rect.y + rect.h), ...nearby.flatMap(segment => [segment.a.y, segment.b.y])) + context.channelSpacing) / ROUTING_PITCH) * ROUTING_PITCH;
  const rails = [true, false].map(above => edges.map((edge, i) => {
    const fan = above ? offsets[i] : span - offsets[i];
    const rail = start.x < target.x ? offsets[i] : span - offsets[i];
    const y = above ? top - span + rail : bottom + rail;
    return simplifyOrthogonalPoints([edge.source, { x: start.x + fan, y: edge.source.y }, { x: start.x + fan, y },
      { x: target.x - fan, y }, { x: target.x - fan, y: edge.target.y }, edge.target]);
  })).sort((a, b) => a.reduce((sum, points) => sum + pathLength(points), 0) - b.reduce((sum, points) => sum + pathLength(points), 0));
  // ponytail: three shared skeletons; use joint bundle A* for winding corridors.
  for (const paths of [...candidates, ...rails]) {
    const reserved = new TrackOccupancy();
    reserved.addAll(occupancy.segments);
    if (paths.every((points, i) => {
      const edge = edges[i];
      if (points.length < 2 || !followsFace(edge.source, points[1], edge.sourceSide ?? 'output') || !followsFace(edge.target, points.at(-2)!, edge.targetSide ?? 'input')
        || !pathIsClear(points, edge, reserved, context, false)) return false;
      reserved.addAll(cableSegments(points, edge));
      return true;
    })) return new Map(edges.map((edge, i) => [edge.id, paths[i]]));
  }
  return new Map();
};

const routeOneEdge = (edge: EdgeRouteInput, occupancy: TrackOccupancy, context: RouteContext, preferred?: XY[]): RoutedEdge => {
  const source = validPoint(edge.source), target = validPoint(edge.target);
  const sourceObstacle = context.obstacleByNodeId.get(edge.sourceNodeId);
  const targetObstacle = context.obstacleByNodeId.get(edge.targetNodeId);
  const uniqueLeads = (point: XY, side: PortSide, obstacle?: Rect) => {
    const desired = outwardLead(point, side, context.margin, obstacle);
    const minimum = outwardLead(point, side, 0, obstacle);
    return samePoint(desired, minimum) ? [desired] : [desired, minimum];
  };
  const sourceLeads = uniqueLeads(source, edge.sourceSide ?? 'output', sourceObstacle);
  const targetLeads = uniqueLeads(target, edge.targetSide ?? 'input', targetObstacle);
  const sharedSource = occupancy.segments.some(segment => segment.edge.id !== edge.id && samePoint(segment.edge.source, source));
  const sharedTarget = occupancy.segments.some(segment => segment.edge.id !== edge.id && samePoint(segment.edge.target, target));

  // Keep the preferred visual leads unless another escape removes a real crossing.
  let crossedCandidate: RoutedEdge | undefined, bestCrossings = Infinity;
  for (const sourceLead of sourceLeads) for (const targetLead of targetLeads) {
    const sourceEscape: CableSegment = { a: source, b: sourceLead, edge, index: 0 };
    const targetEscape: CableSegment = { a: targetLead, b: target, edge, index: -1 };
    const labelledEscapes = [
      { segment: sourceEscape, ownNodeId: edge.sourceNodeId },
      { segment: targetEscape, ownNodeId: edge.targetNodeId },
    ].filter(item => !samePoint(item.segment.a, item.segment.b));
    const escapes = labelledEscapes.map(item => item.segment);
    const escapeHitsComponent = labelledEscapes.some(({ segment, ownNodeId }) => context.obstacleIndex.nearby(segment)
      .some(rect => context.obstacleNodeByRect.get(rect) !== ownNodeId && segmentHitsRect(segment, rect)));
    const escapeHitsCable = escapes.some(segment => occupancy.nearby(segment, context.channelSpacing).some(occupied => occupied.edge.id !== edge.id && relationBlocked(cableRelation(segment, occupied, cableLaneSpacing(edge, occupied.edge, context.spacing)), segment, occupied, context.margin, true)));
    if (escapeHitsComponent || escapeHitsCable) continue;

    const anchors = [sourceLead, ...(edge.waypoints ?? []).map(validPoint), targetLead];
    const sourceFace = edge.sourceSide ?? 'output', targetFace = edge.targetSide ?? 'input';
    const straight = sourceLead.y === targetLead.y && (
      (['east', 'output'].includes(sourceFace) && ['west', 'input'].includes(targetFace) && sourceLead.x <= targetLead.x)
      || (['west', 'input'].includes(sourceFace) && ['east', 'output'].includes(targetFace) && sourceLead.x >= targetLead.x))
      || sourceLead.x === targetLead.x && (
        sourceFace === 'south' && targetFace === 'north' && sourceLead.y <= targetLead.y
        || sourceFace === 'north' && targetFace === 'south' && sourceLead.y >= targetLead.y);
    const direct = !preferred && !edge.waypoints?.length && straight
      && !context.obstacleIndex.hits({ a: sourceLead, b: targetLead })
      && !occupancy.nearby({ a: sourceLead, b: targetLead }, context.channelSpacing).some(occupied => occupied.edge.id !== edge.id
        && relationBlocked(cableRelation({ a: sourceLead, b: targetLead, edge, index: -1 }, occupied, cableLaneSpacing(edge, occupied.edge, context.spacing)), { a: sourceLead, b: targetLead, edge, index: -1 }, occupied, context.margin, false));
    const quick = preferred ? [sourceLead, ...preferred.slice(1, -1), targetLead] : direct ? [sourceLead, targetLead] : quickPath(sourceLead, targetLead, edge, context, occupancy);
    // ponytail: after a crossing route, test only cheap alternatives; use full
    // A* alternatives if further route-quality improvements warrant the cost.
    if (crossedCandidate && !quick) continue;
    for (const useQuick of quick ? [true, false] : [false]) {
      const middle: XY[] = [sourceLead];
      const localSegments = [...escapes];
      let failed = false;
      if (useQuick) middle.push(...quick!.slice(1));
      else for (let i = 1; i < anchors.length; i++) {
        const cache = new Map<string, { obstacle: boolean; occupied: CableSegment[] }>();
        let leg = findGridPath(anchors[i - 1], anchors[i], edge, context, occupancy, localSegments, context.spacing, context.margin, false, cache, context.stats);
        if (!leg) leg = findGridPath(anchors[i - 1], anchors[i], edge, context, occupancy, localSegments, context.spacing, context.margin, true, cache, context.stats);
        if (!leg) {
          if (context.stats) context.stats.denseFallbacks++;
          leg = findGridPath(anchors[i - 1], anchors[i], edge, context, occupancy, localSegments, context.spacing, context.margin, false, cache, context.stats, true)
            ?? findGridPath(anchors[i - 1], anchors[i], edge, context, occupancy, localSegments, context.spacing, context.margin, true, cache, context.stats, true);
        }
        if (!leg) { failed = true; break; }
        middle.push(...leg.slice(1));
        localSegments.push(...cableSegments(leg, edge));
      }
      if (failed) continue;
      const joined = [source, ...middle, target].filter((point, i, all) => i === 0 || !samePoint(point, all[i - 1]));
      const points = edge.waypoints?.length ? joined : simplifyOrthogonalPoints(joined);
      if (!isOrthogonalPath(points)) continue;
      const finalSegments = cableSegments(points, edge);
      if (!finalSegments.length || !sharedSource && !followsFace(source, points[1], sourceFace)
        || !sharedTarget && !followsFace(target, points.at(-2)!, targetFace)) continue;
      // Bundle guides and A* output share the same final clearance checks.
      if (!pathIsClear(points, edge, occupancy, context, !useQuick)) continue;
      const route: RoutedEdge = { id: edge.id, status: 'routed', points, path: pointsToSvgPath(points), crossings: [] };
      if (useQuick) {
        if (context.stats) context.stats[direct ? 'directRoutes' : 'quickRoutes']++;
        return route;
      }
      const crossings = new Set<string>();
      for (const segment of finalSegments) for (const occupied of occupancy.nearby(segment, 0)) {
        if (occupied.edge.id === edge.id || segmentRelation(segment, occupied, 0) !== 'crossing') continue;
        const point = crossingPoint(segment, occupied);
        crossings.add(`${occupied.edge.id}:${point.x},${point.y}`);
      }
      if (!crossings.size) return route;
      if (crossings.size < bestCrossings) { bestCrossings = crossings.size; crossedCandidate = route; }
    }
  }
  if (crossedCandidate) return crossedCandidate;
  return { id: edge.id, status: 'unroutable', points: [], path: '', crossings: [] };
};

const addCrossingReports = (routes: Map<string, RoutedEdge>, byEdge: Map<string, EdgeRouteInput>) => {
  const routed = [...routes.values()].filter(route => route.status === 'routed').sort((a, b) => a.id.localeCompare(b.id));
  const routeById = new Map(routed.map(route => [route.id, route]));
  const occupancy = new TrackOccupancy(), reported = new Set<string>();
  for (const route of routed) {
    const segments = cableSegments(route.points, byEdge.get(route.id)!);
    for (const segment of segments) for (const occupied of occupancy.nearby(segment, 0)) {
      if (segmentRelation(segment, occupied, 0) !== 'crossing') continue;
      const point = crossingPoint(segment, occupied);
      const key = `${occupied.edge.id}:${occupied.index}:${route.id}:${segment.index}:${point.x},${point.y}`;
      if (reported.has(key)) continue;
      reported.add(key);
      route.crossings.push({ point, withEdgeId: occupied.edge.id, segmentIndex: segment.index });
      routeById.get(occupied.edge.id)?.crossings.push({ point, withEdgeId: route.id, segmentIndex: occupied.index });
    }
    occupancy.addAll(segments);
  }
  for (const route of routed) route.crossings.sort((a, b) => a.segmentIndex - b.segmentIndex || a.point.x - b.point.x || a.point.y - b.point.y || a.withEdgeId.localeCompare(b.withEdgeId));
};

const unconstrainedLength = (edge: EdgeRouteInput, context: RouteContext) => {
  const source = validPoint(edge.source), target = validPoint(edge.target);
  const sourceLead = outwardLead(source, edge.sourceSide ?? 'output', context.margin, context.obstacleByNodeId.get(edge.sourceNodeId));
  const targetLead = outwardLead(target, edge.targetSide ?? 'input', context.margin, context.obstacleByNodeId.get(edge.targetNodeId));
  const anchors = [source, sourceLead, ...(edge.waypoints ?? []).map(validPoint), targetLead, target];
  return anchors.slice(1).reduce((sum, point, i) => sum + Math.abs(point.x - anchors[i].x) + Math.abs(point.y - anchors[i].y), 0);
};

/** Routes against a reusable obstacle scene. */
export const routeEdgesInScene = (edges: EdgeRouteInput[], scene: RoutingScene, options: RouteEdgesOptions = {}): RoutedEdge[] => {
  if (!edges.length) return [];
  const spacing = Math.max(0, finite(options.laneSpacing ?? options.laneGap ?? CABLE_LANE_SPACING));
  const margin = Math.max(0, finite(options.portMargin ?? options.stub ?? PORT_MARGIN));
  const categorized = edges.some(edge => edge.category);
  const families = new Set([...edges, ...(options.occupiedRoutes ?? []).map(route => route.edge)].flatMap(edge => edge.category ?? []));
  const channelSpacing = families.size > 1 ? Math.max(spacing, CABLE_CATEGORY_SPACING) : spacing;
  const context: RouteContext = { ...scene, spacing, channelSpacing, margin, stats: options.stats };
  const sorted = [...edges].sort((a, b) => (categorized ? Number(!!b.waypoints?.length) - Number(!!a.waypoints?.length)
    || CABLE_CATEGORIES.indexOf(a.category ?? 'control') - CABLE_CATEGORIES.indexOf(b.category ?? 'control')
    || a.source.y - b.source.y || a.target.y - b.target.y : 0) || a.id.localeCompare(b.id));
  const corridors = new Map<string, EdgeRouteInput[]>();
  for (const edge of sorted) {
    if (!edge.category || edge.waypoints?.length || !['east', 'output'].includes(edge.sourceSide ?? 'output') || !['west', 'input'].includes(edge.targetSide ?? 'input')) continue;
    const source = outwardLead(edge.source, edge.sourceSide ?? 'output', margin, scene.obstacleByNodeId.get(edge.sourceNodeId));
    const target = outwardLead(edge.target, edge.targetSide ?? 'input', margin, scene.obstacleByNodeId.get(edge.targetNodeId));
    const key = `${source.x}:${target.x}`;
    (corridors.get(key) ?? corridors.set(key, []).get(key)!).push(edge);
  }
  const bundleByEdge = new Map([...corridors.values()].filter(group => group.length > 1).flatMap(group => group.map(edge => [edge.id, group] as const)));
  const byEdge = new Map(sorted.map(edge => [edge.id, edge]));
  // One rip-up pass reverses the original priority, so the first cable cannot keep
  // permanent ownership of a bottleneck. More rotations remain opt-in for callers
  // routing unusually congested diagrams.
  const iterations = Math.max(1, Math.min(sorted.length, Math.floor(finite(options.ripUpIterations ?? Math.min(sorted.length, 2)))));
  const orders = [sorted];
  if (iterations > 1) orders.push([...sorted].reverse());
  for (let offset = 1; orders.length < iterations; offset++) orders.push([...sorted.slice(offset), ...sorted.slice(0, offset)]);
  let bestRoutes: Map<string, RoutedEdge> | undefined, bestScore: [number, number, number, number, string] | undefined;

  const terminalReservations = sorted.flatMap(edge => {
    const source = validPoint(edge.source), target = validPoint(edge.target);
    const sourceObstacle = scene.obstacleByNodeId.get(edge.sourceNodeId);
    const targetObstacle = scene.obstacleByNodeId.get(edge.targetNodeId);
    const sourceLead = outwardLead(source, edge.sourceSide ?? 'output', margin, sourceObstacle);
    const targetLead = outwardLead(target, edge.targetSide ?? 'input', margin, targetObstacle);
    return [
      { a: source, b: sourceLead, edge, index: 0 },
      { a: targetLead, b: target, edge, index: -1 },
    ].filter(segment => !samePoint(segment.a, segment.b));
  });

  for (let pass = 0; pass < orders.length; pass++) {
    const passStart = options.stats ? performance.now() : 0;
    const order = categorized ? [...orders[pass]].sort((a, b) => Number(!!b.waypoints?.length) - Number(!!a.waypoints?.length)) : orders[pass];
    const occupancy = new TrackOccupancy(), routes = new Map<string, RoutedEdge>();
    for (const fixed of options.occupiedRoutes ?? []) {
      if (fixed.points.length > 1 && isOrthogonalPath(fixed.points)) occupancy.addAll(cableSegments(fixed.points, fixed.edge));
    }
    // Reserve every connector's exit corridor up front so an early cable cannot
    // claim the bend point needed by a cable routed later in the pass.
    occupancy.addAll(terminalReservations);
    const planned = new Set<EdgeRouteInput[]>(), guides = new Map<string, XY[]>();
    for (const edge of order) {
      const edgeStart = options.stats ? performance.now() : 0;
      const group = bundleByEdge.get(edge.id);
      if (group && !planned.has(group)) {
        for (const [id, points] of bundlePaths(group, occupancy, context)) guides.set(id, points);
        planned.add(group);
      }
      const route = routeOneEdge(edge, occupancy, context, guides.get(edge.id));
      if (options.stats) options.stats.edgeMs[edge.id] = (options.stats.edgeMs[edge.id] ?? 0) + performance.now() - edgeStart;
      routes.set(edge.id, route);
      if (route.status === 'routed') occupancy.addAll(cableSegments(route.points, edge));
    }
    addCrossingReports(routes, byEdge);
    if (options.stats) options.stats.passMs.push(performance.now() - passStart);
    const values = [...routes.values()];
    const score: [number, number, number, number, string] = [
      values.filter(route => route.status === 'unroutable').length,
      values.reduce((sum, route) => sum + route.crossings.length, 0),
      values.reduce((sum, route) => sum + pathLength(route.points) + (byEdge.get(route.id)?.category ? GRID * bendCount(route.points) : 0), 0),
      values.reduce((sum, route) => sum + bendCount(route.points), 0),
      sorted.map(edge => routes.get(edge.id)?.path ?? '').join('|'),
    ];
    const better = !bestScore || score[0] < bestScore[0] || score[0] === bestScore[0] && (score[1] < bestScore[1]
      || score[1] === bestScore[1] && (score[2] < bestScore[2] || score[2] === bestScore[2] && (score[3] < bestScore[3] || score[3] === bestScore[3] && score[4] < bestScore[4])));
    if (better) { bestScore = score; bestRoutes = routes; }
    // A third deterministic order is only worth its cost when two orders still
    // leave failures or crossings; never override an explicit pass budget.
    if (pass === orders.length - 1 && pass === 1 && options.ripUpIterations == null && sorted.length > 2 && sorted.length <= 4
      && bestScore && (bestScore[0] > 0 || bestScore[1] > 0)) orders.push([...sorted.slice(1), sorted[0]]);
    // If every cable already attained its absolute Manhattan lower bound, no
    // ordering can improve it and a rip-up pass would only duplicate all work.
    if (pass === 0 && values.every(route => route.status === 'routed' && !route.crossings.length && pathLength(route.points) === unconstrainedLength(byEdge.get(route.id)!, context))) break;
  }
  return edges.map(edge => bestRoutes!.get(edge.id)!);
};

/** Deterministic orthogonal A* with adaptive dense/sparse tracks and rip-up/reroute passes. */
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
