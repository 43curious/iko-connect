import { create } from 'zustand';
import { nanoid } from 'nanoid';
import { CATEGORY_COLORS, NODE_TYPES, recognizedLayout, templateSignal } from '../nodes/NodeTypes';
import { hasEthernetPort } from '../types/graph';
import type { Edge, Node, Port, SignalType, Viewport, Vlan, XY } from '../types/graph';
import { cableCorridorGap, GRID, nodeHeight, nodeWidth, portDirection, portPosition, snapToGrid, snapXY } from '../components/canvas/geometry';
import { canvasDataFromState, canvasLimitError, documentRouting, normalizeCanvasData, uniqueSpaceName } from './canvasDocument';
import type { RoutingMode } from './canvasDocument';
import { createGraphIndex } from '../graph/indexes';
import { CABLE_CATEGORIES, cableCategory } from '../graph/cableCategories';
import type { CableCategory } from '../graph/cableCategories';
import { canConnect, followPortDirections, portsAreCompatible, reconnectCables } from '../graph/connections';
import type { CableEnd } from '../graph/connections';
export { portsAreCompatible } from '../graph/connections';

type Space = { name: string; color: string };
type Snapshot = Pick<CanvasState, 'nodes' | 'edges' | 'spaces' | 'vlans'>;

interface CanvasState {
  nodes: Node[];
  edges: Edge[];
  viewport: Viewport;
  spaces: Space[];
  vlans: Vlan[];
  /** Cable routing mode, saved with the document. */
  routing: RoutingMode;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  selectedEdgeIds: string[];
  selectedVlanId: string | null;
  selectedNodeIds: string[];
  draggingNodeId: string | null;
  portLayer: number;
  /** A refusal to show the user, such as reaching the project size limit. */
  notice: string | null;
  clearNotice: () => void;
  /** Monotonic invalidation key for routing-relevant document changes. */
  geometryRevision: number;
  /** Original document captured for an in-progress UI transaction. */
  transaction: Snapshot | null;
  past: Snapshot[];
  future: Snapshot[];
  addNode: (type: string, position: XY) => void;
  addCustomNode: (label: string, inputs: (string | Pick<Port, 'label' | 'signalType' | 'position' | 'groupId'>)[], outputs: (string | Pick<Port, 'label' | 'signalType' | 'position' | 'groupId'>)[], position: XY, category?: string, catalogId?: string, bidirectional?: (string | Pick<Port, 'label' | 'signalType' | 'position' | 'groupId'>)[], emoji?: string, layout?: Node['layout']) => void;
  pasteNodes: (nodes: Node[], edges: Edge[], offset: XY) => void;
  importCanvas: (data: Snapshot & { viewport: Viewport; routing?: RoutingMode }) => void;
  updateCatalogCategory: (catalogId: string, category: string, label?: string) => void;
  reassignCategory: (from: string, to: string) => void;
  updateNode: (id: string, updates: Partial<Node>) => void;
  deleteNode: (id: string) => void;
  /**
   * Connects two ports. Never removes existing cables: returns a message when
   * the connection is refused (occupied input / bidirectional port) or when it
   * is accepted with a warning (one output feeding several cables).
   */
  addEdge: (sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId: string) => string | undefined;
  setEdgeWaypoints: (id: string, waypoints: XY[], snap?: boolean) => void;
  resetEdgeRoute: (id: string) => void;
  deleteEdge: (id: string) => void;
  setViewport: (viewport: Viewport) => void;
  setRouting: (routing: RoutingMode) => void;
  selectNode: (id: string | null, additive?: boolean) => void;
  selectEdge: (id: string | null, additive?: boolean) => void;
  selectEdges: (ids: string[]) => void;
  reconnectEdges: (ids: string[], end: CableEnd, nodeId: string, portId: string) => string | undefined;
  deleteEdges: (ids: string[]) => void;
  selectVlan: (id: string | null) => void;
  selectAll: () => void;
  setDraggingNode: (id: string | null) => void;
  moveNodeTransient: (id: string, position: XY) => void;
  finishNodeDrag: (id: string, pending?: XY) => void;
  setPortLayer: (layer: number) => void;
  beginTransaction: () => void;
  commitTransaction: () => void;
  cancelTransaction: () => void;
  addSpace: (name: string) => void;
  updateSpace: (name: string, updates: Partial<Space>) => void;
  moveSpace: (name: string, dx: number, dy: number) => void;
  deleteSpace: (name: string) => void;
  addVlan: (tag: number, name: string, color?: string) => void;
  updateVlan: (id: string, updates: Partial<Pick<Vlan, 'tag' | 'name' | 'color'>>) => void;
  deleteVlan: (id: string) => void;
  setNodeVlanAssignment: (nodeId: string, vlanId: string, assigned: boolean) => void;
  autoAlign: () => void;
  undo: () => void;
  redo: () => void;
  loadFromStorage: () => void;
  loadShared: (data: Snapshot & { viewport: Viewport; routing?: RoutingMode }) => void;
  saveToStorage: () => void;
}

const STORAGE_KEY = 'audiopatch-graph';
/** Refuse an addition that would take the project over its size limit, keeping the document unchanged. */
const overLimit = (s: CanvasState, devices: number, cables: number) => {
  const notice = canvasLimitError(s.nodes.length + devices, s.edges.length + cables);
  return notice ? { notice } : undefined;
};
const snap = (s: CanvasState): Snapshot => ({ nodes: s.nodes, edges: s.edges, spaces: s.spaces, vlans: s.vlans });
const withHistory = (s: CanvasState) => s.transaction ? {} : ({ past: [...s.past.slice(-49), snap(s)], future: [] });
const snapshotChanged = (a: Snapshot, b: Snapshot) => JSON.stringify(a) !== JSON.stringify(b);
const samePosition = (a: XY, b: XY) => a.x === b.x && a.y === b.y;
const edgeSelection = (ids: string[], edges: Edge[]) => {
  const known = new Set(edges.map(edge => edge.id)), selectedEdgeIds = [...new Set(ids)].filter(id => known.has(id));
  return { selectedEdgeId: selectedEdgeIds.length === 1 ? selectedEdgeIds[0] : null, selectedEdgeIds };
};
const geometryChanged = (a: Pick<Snapshot, 'nodes' | 'edges'>, b: Pick<Snapshot, 'nodes' | 'edges'>) => {
  if (a.nodes.length !== b.nodes.length || a.edges.length !== b.edges.length) return true;
  const nodes = new Map(b.nodes.map(node => [node.id, node]));
  for (const node of a.nodes) {
    const other = nodes.get(node.id);
    if (!other || !samePosition(node.position, other.position) || node.layout !== other.layout || node.ports.length !== other.ports.length) return true;
    for (let i = 0; i < node.ports.length; i++) {
      const x = node.ports[i], y = other.ports[i];
      if (x.id !== y.id || x.label !== y.label || x.side !== y.side || x.position !== y.position || x.signalType !== y.signalType
        || x.groupId !== y.groupId || (x.aliases ?? []).join('\0') !== (y.aliases ?? []).join('\0')) return true;
    }
  }
  return a.edges.some((edge, i) => {
    const other = b.edges[i];
    return !other || edge.id !== other.id || edge.sourceNodeId !== other.sourceNodeId || edge.sourcePortId !== other.sourcePortId
      || edge.targetNodeId !== other.targetNodeId || edge.targetPortId !== other.targetPortId
      || JSON.stringify(edge.waypoints ?? []) !== JSON.stringify(other.waypoints ?? []);
  });
};
const expandLabels = (labels: string[]) => labels.flatMap(label => {
  const m = label.match(/^(.*?)(\d+)-(\d+)(.*)$/);
  if (!m) return [label];
  const [, before, a, b, after] = m;
  const start = Number(a), end = Number(b);
  return Array.from({ length: end - start + 1 }, (_, i) => `${before}${start + i}${after}`);
});
const port = (label: string, side: Port['side'], position?: Port['position']): Port => ({ id: nanoid(8), label: label.trim(), side, position, signalType: templateSignal(label) });
const customPort = (x: string | Pick<Port, 'label' | 'signalType' | 'position' | 'groupId'>, side: Port['side']): Port => typeof x === 'string' ? port(x, side) : { id: nanoid(8), label: x.label.trim(), side, position: x.position, signalType: x.signalType, ...(x.groupId ? { groupId: x.groupId } : {}) };
export const NODE_GAP = GRID * 2;
const AUTO_ALIGN_GAP = GRID * 2;
const overlaps = (a: Node, b: Node, gap = NODE_GAP) => a.position.x < b.position.x + nodeWidth(b) + gap && a.position.x + nodeWidth(a) + gap > b.position.x && a.position.y < b.position.y + nodeHeight(b) + gap && a.position.y + nodeHeight(a) + gap > b.position.y;
const firstFree = (node: Node, nodes: Node[]) => {
  const step = NODE_GAP;
  for (let i = 0, n = node; i < 200; i++, n = { ...node, position: snapXY({ x: node.position.x + i * step, y: node.position.y + i * step }) }) if (!nodes.some(x => overlaps(n, x))) return n;
  return node;
};
type AlignmentIndex = {
  incident: Map<string, Edge[]>;
  ports: Map<string, Map<string, Port>>;
  geometry: Map<string, { width: number; height: number; portY: Map<string, number> }>;
  rank: Record<string, number>;
  categories: Map<string, CableCategory>;
  bands: Map<CableCategory, { top: number; bottom: number }>;
};
const alignGroup = (group: Node[], groupEdges: Edge[], placed: Map<string, Node>, { incident, ports, geometry, rank, categories, bands }: AlignmentIndex) => {
  const bandOrigin = bands.size ? Math.min(...[...bands.values()].map(band => band.top)) : 0;
  const categoryOrder = (node: Node) => bands.size ? CABLE_CATEGORIES.indexOf(categories.get(node.id)!) : 0;

  const x0 = Math.min(...group.map(n => n.position.x));
  const cols = Object.entries(group.reduce<Record<number, Node[]>>((a, n) => ((a[rank[n.id]] ??= []).push(n), a), {})).sort(([a], [b]) => Number(a) - Number(b)).map(([r, ns]) => ({ r: Number(r), ns: ns.sort((a, b) => a.position.y - b.position.y) }));
  // Bands stack vertically, so each band packs its own columns and corridor
  // gaps: a wide switch or busy trunk in one band must not push every other
  // band's next column to the right. Cross-band cables still flow left to right.
  const bandOf = (id: string) => bands.size ? categories.get(id)! : '';
  const columnKey = (id: string) => `${bandOf(id)}:${rank[id]}`;
  const bandChannels = new Map<string, number>();
  for (const edge of groupEdges) {
    const from = rank[edge.sourceNodeId], to = rank[edge.targetNodeId];
    const targetBand = bandOf(edge.targetNodeId), sourceBand = bandOf(edge.sourceNodeId);
    for (let boundary = Math.min(from, to); boundary < Math.max(from, to); boundary++) {
      const k = `${targetBand}:${boundary}`;
      bandChannels.set(k, (bandChannels.get(k) ?? 0) + 1);
      if (sourceBand !== targetBand) {
        const sk = `${sourceBand}:${boundary}`;
        bandChannels.set(sk, (bandChannels.get(sk) ?? 0) + 1);
      }
    }
  }
  const columnWidth = new Map<string, number>();
  for (const node of group) columnWidth.set(columnKey(node.id), Math.max(columnWidth.get(columnKey(node.id)) ?? 0, geometry.get(node.id)!.width));
  const crossBand = new Map<string, Edge[]>();
  for (const edge of groupEdges) {
    const from = edge.sourceNodeId, to = edge.targetNodeId;
    if (bandOf(from) !== bandOf(to) && rank[from] < rank[to]) (crossBand.get(columnKey(to)) ?? crossBand.set(columnKey(to), []).get(columnKey(to))!).push(edge);
  }
  const columnX = new Map<string, number>(), bandRight = new Map<string, number>(), bandPrevRank = new Map<string, number>();
  cols.forEach(column => {
    for (const key of new Set(column.ns.map(node => columnKey(node.id)))) {
      const band = key.slice(0, key.lastIndexOf(':'));
      const prevRank = bandPrevRank.get(band);
      const bandLanes = prevRank == null ? 0 : Math.max(0, ...Array.from({ length: column.r - prevRank }, (_, offset) => bandChannels.get(`${band}:${prevRank + offset}`) ?? 0));
      const gap = cableCorridorGap(bandLanes);
      let x = bandRight.has(band) ? bandRight.get(band)! + gap : x0;
      for (const edge of crossBand.get(key) ?? []) {
        const from = columnKey(edge.sourceNodeId);
        const crossGap = cableCorridorGap(crossBand.get(key)!.length);
        x = Math.max(x, columnX.get(from)! + columnWidth.get(from)! + Math.max(gap, crossGap));
      }
      columnX.set(key, x);
      bandRight.set(band, x + columnWidth.get(key)!);
      bandPrevRank.set(band, column.r);
    }
  });
  // Normalize vertical ordering to [0, 1] across columns and external spaces so
  // barycenter sweeps never average 0-based indices with raw pixel coordinates.
  const order = new Map<string, number>();
  for (const col of cols) col.ns.forEach((n, i) => order.set(n.id, col.ns.length > 1 ? i / (col.ns.length - 1) : 0.5));
  let extMinY = Infinity, extMaxY = -Infinity;
  for (const node of placed.values()) {
    if (order.has(node.id)) continue;
    extMinY = Math.min(extMinY, node.position.y);
    extMaxY = Math.max(extMaxY, node.position.y);
  }
  const normalizedOrder = (id: string, fallback: number) => {
    const known = order.get(id);
    if (known !== undefined) return known;
    const other = placed.get(id);
    if (!other) return fallback;
    return extMaxY > extMinY ? (other.position.y - extMinY) / (extMaxY - extMinY) : 0.5;
  };
  const neighbors = new Map(group.map(node => [node.id, (incident.get(node.id) ?? []).map(edge => edge.sourceNodeId === node.id ? edge.targetNodeId : edge.sourceNodeId)]));
  const portOrder = new Map(group.map(node => {
    const offsets = (incident.get(node.id) ?? []).flatMap(edge => {
      const source = edge.sourceNodeId === node.id;
      const other = geometry.get(source ? edge.targetNodeId : edge.sourceNodeId);
      const ownY = geometry.get(node.id)!.portY.get(source ? edge.sourcePortId : edge.targetPortId);
      const otherY = other?.portY.get(source ? edge.targetPortId : edge.sourcePortId);
      return ownY == null || otherY == null ? [] : [otherY - ownY];
    });
    return [node.id, offsets.reduce((sum, offset) => sum + offset, 0) / (offsets.length || 1)];
  }));
  const reversed = [...cols].reverse();
  for (let pass = 0; pass < 4; pass++) for (const col of pass % 2 ? reversed : cols) {
    // Neighbor order changes between columns, never during a column's sort.
    const scores = new Map(col.ns.map(node => {
      const ids = neighbors.get(node.id)!, self = order.get(node.id) ?? 0.5;
      return [node.id, ids.length ? ids.reduce((sum, id) => sum + normalizedOrder(id, self), 0) / ids.length : self];
    }));
    col.ns.sort((a, b) => categoryOrder(a) - categoryOrder(b) || scores.get(a.id)! - scores.get(b.id)! || portOrder.get(a.id)! - portOrder.get(b.id)!);
    col.ns.forEach((n, i) => order.set(n.id, col.ns.length > 1 ? i / (col.ns.length - 1) : 0.5));
  }

  group.forEach(node => placed.set(node.id, { ...node, position: snapXY({ x: columnX.get(columnKey(node.id))!, y: node.position.y }) }));
  const connections = new Map(group.map(node => [node.id, (incident.get(node.id) ?? []).flatMap(edge => {
    const source = edge.sourceNodeId === node.id, otherId = source ? edge.targetNodeId : edge.sourceNodeId;
    if (!placed.has(otherId)) return [];
    const ownPortId = source ? edge.sourcePortId : edge.targetPortId, otherPortId = source ? edge.targetPortId : edge.sourcePortId;
    const other = placed.get(otherId)!;
    const ownPort = ports.get(node.id)?.get(ownPortId), otherPort = ports.get(otherId)?.get(otherPortId);
    const ownFace = ownPort && portDirection(node, ownPort), otherFace = otherPort && portDirection(other, otherPort);
    // Opposing vertical rails need a clear run, not coincident port Y coordinates.
    const leadGap = ownFace === 'south' && otherFace === 'north' ? -GRID * 3 : ownFace === 'north' && otherFace === 'south' ? GRID * 3 : 0;
    return [{ otherId, offset: geometry.get(otherId)!.portY.get(otherPortId)! - geometry.get(node.id)!.portY.get(ownPortId)! + leadGap }];
  })]));
  const placeColumn = (col: typeof cols[number], ns: Node[] = col.ns) => {
    const band = bands.get(categories.get(ns[0].id)!);
    const hasConn: boolean[] = [];
    const desired = ns.map(node => {
      const current = placed.get(node.id)!;
      const candidates = connections.get(node.id)!.map(connection => placed.get(connection.otherId)!.position.y + connection.offset).sort((a, b) => a - b);
      hasConn.push(candidates.length > 0);
      // Upper median minimizes cable length, matching shortestNodeY's tie rule.
      return candidates.length ? snapToGrid(candidates[Math.floor(candidates.length / 2)]) : current.position.y;
    });
    const ys: number[] = [];
    // Switch heights are not grid multiples; round pitch up before snapping.
    ns.forEach((node, i) => {
      const minimum = i ? ys[i - 1] + Math.ceil((geometry.get(ns[i - 1].id)!.height + AUTO_ALIGN_GAP) / GRID) * GRID : 0;
      ys.push(minimum);
    });
    const shifts = ys.map((y, i) => desired[i] - y).sort((a, b) => a - b);
    const middle = Math.floor(shifts.length / 2);
    // An even median has equally good cable anchors: keep the closest current
    // position instead of averaging ties and drifting the entire diagram.
    let shift = shifts.length % 2 ? shifts[middle] : Math.max(shifts[middle - 1], Math.min(placed.get(ns[0].id)!.position.y, shifts[middle]));
    let localTop = bandOrigin, maxBottom = Infinity;
    if (band) {
      // Check every preceding-band node in the space whose X span overlaps this
      // column-band, since bands pack their columns independently.
      const key = columnKey(ns[0].id), x = columnX.get(key)!, width = columnWidth.get(key)!, catOrder = categoryOrder(ns[0]);
      const preceding = group.filter(node => {
        if (categoryOrder(node) >= catOrder) return false;
        const otherX = placed.get(node.id)!.position.x, otherW = geometry.get(node.id)!.width;
        return otherX < x + width && otherX + otherW > x;
      });
      localTop = preceding.length ? Math.ceil((Math.max(...preceding.map(node => placed.get(node.id)!.position.y + geometry.get(node.id)!.height)) + GRID * 3) / GRID) * GRID : bandOrigin;
      maxBottom = band.bottom;
      shift = Math.max(localTop, Math.min(snapToGrid(shift), Math.floor((maxBottom - ys.at(-1)! - geometry.get(ns.at(-1)!.id)!.height) / GRID) * GRID));
    }
    // Relax connected nodes individually toward their port anchors (isotonic PAV)
    // so fan-out targets line up straight across from spaced source ports, while
    // keeping disconnected nodes compactly packed. Merged blocks use the L1
    // median clamped to the current position on even ties to prevent drift.
    let finalYs = ys.map(y => y + shift);
    const connectedCount = hasConn.filter(Boolean).length;
    if (ns.length >= 2 && connectedCount >= 2) {
      const zs = ns.map((_, i) => (hasConn[i] ? desired[i] : finalYs[i]) - ys[i]);
      const blockMedian = (start: number, end: number) => {
        const vals = zs.slice(start, end + 1).sort((a, b) => a - b);
        const mid = Math.floor(vals.length / 2);
        const current = placed.get(ns[start].id)!.position.y - ys[start];
        return vals.length % 2 ? vals[mid] : Math.max(vals[mid - 1], Math.min(current, vals[mid]));
      };
      const blocks: { start: number; end: number; value: number }[] = [];
      for (let i = 0; i < ns.length; i++) {
        blocks.push({ start: i, end: i, value: zs[i] });
        while (blocks.length >= 2 && blocks.at(-2)!.value > blocks.at(-1)!.value) {
          const b = blocks.pop()!, a = blocks.at(-1)!;
          a.end = b.end;
          a.value = blockMedian(a.start, a.end);
        }
      }
      finalYs = new Array<number>(ns.length);
      for (const block of blocks) {
        const base = snapToGrid(block.value);
        for (let i = block.start; i <= block.end; i++) finalYs[i] = ys[i] + base;
      }
      // Enforce minimum pitch and band bounds after grid snapping.
      if (band && finalYs[0] < localTop) finalYs[0] = localTop;
      for (let i = 1; i < ns.length; i++) {
        const minY = finalYs[i - 1] + (ys[i] - ys[i - 1]);
        if (finalYs[i] < minY) finalYs[i] = minY;
      }
      if (band) {
        const lastIdx = ns.length - 1;
        const maxLast = Math.floor((maxBottom - geometry.get(ns[lastIdx].id)!.height) / GRID) * GRID;
        if (finalYs[lastIdx] > maxLast) {
          finalYs[lastIdx] = maxLast;
          for (let i = lastIdx - 1; i >= 0; i--) {
            const maxY = finalYs[i + 1] - (ys[i + 1] - ys[i]);
            if (finalYs[i] > maxY) finalYs[i] = maxY;
          }
          if (finalYs[0] < localTop) {
            finalYs[0] = localTop;
            for (let i = 1; i < ns.length; i++) {
              const minY = finalYs[i - 1] + (ys[i] - ys[i - 1]);
              if (finalYs[i] < minY) finalYs[i] = minY;
            }
          }
        }
      }
    }
    ns.forEach((node, i) => placed.set(node.id, { ...node, position: snapXY({ x: columnX.get(columnKey(node.id))!, y: finalYs[i] }) }));
  };
  // Repeated cable-driven sweeps align connected ports while preserving clear component gaps.
  for (let pass = 0; pass < 6; pass++) for (const col of pass % 2 ? reversed : cols) {
    if (!bands.size) placeColumn(col);
    else for (const category of CABLE_CATEGORIES) {
      const ns = col.ns.filter(node => categories.get(node.id) === category);
      if (ns.length) placeColumn(col, ns);
    }
  }
};
const packSpaces = (placed: Map<string, Node>, groups: string[][], geometry: AlignmentIndex['geometry'], spaceGaps: number[]): Node[] => {
  let cursor = Infinity;
  for (const node of placed.values()) cursor = Math.min(cursor, node.position.x);
  return groups.flatMap((ids, i) => {
    const group = ids.map(id => placed.get(id)!);
    if (!group.length) return [];
    const left = Math.min(...group.map(node => node.position.x)), right = Math.max(...group.map(node => node.position.x + geometry.get(node.id)!.width));
    const moved = group.map(node => ({ ...node, position: { ...node.position, x: node.position.x + cursor - left } }));
    cursor += right - left + spaceGaps[i];
    return moved;
  });
};

/**
 * Columns for one space: signal flows left to right. Feedback loops (a recorder
 * returning to the switcher that feeds it) break at the fewest cables
 * (Eades–Lin–Smyth), so the main path keeps its order whatever order the
 * devices were added in. Ties keep the current left-to-right order.
 */
const layerRanks = (ids: string[], edges: Edge[], nodes: Map<string, Node>, rank: Record<string, number>, downstreamExits?: ReadonlySet<string>) => {
  const index = new Map(ids.map((id, i) => [id, i])), weights = new Map<string, number>();
  for (const edge of edges) {
    const from = index.get(edge.sourceNodeId), to = index.get(edge.targetNodeId);
    if (from == null || to == null || from === to) continue;
    const key = `${from}>${to}`;
    weights.set(key, (weights.get(key) ?? 0) + 1);
  }
  const outs = ids.map(() => new Map<number, number>()), ins = ids.map(() => new Map<number, number>());
  for (const [key, weight] of weights) {
    const [from, to] = key.split('>').map(Number);
    outs[from].set(to, weight); ins[to].set(from, weight);
  }
  const x = ids.map(id => nodes.get(id)!.position.x), live = new Set(ids.map((_, i) => i));
  const degree = (i: number, side: Map<number, number>[]) => { let sum = 0; for (const [j, w] of side[i]) if (live.has(j)) sum += w; return sum; };
  const byPosition = (a: number, b: number) => x[a] - x[b] || a - b;
  const head: number[] = [], tail: number[] = [];
  while (live.size) {
    const remaining = [...live].sort(byPosition);
    const sinks = remaining.filter(i => !degree(i, outs)), sources = remaining.filter(i => !degree(i, ins));
    if (sinks.length) { for (const i of sinks.reverse()) { tail.unshift(i); live.delete(i); } continue; }
    if (sources.length) { for (const i of sources) { head.push(i); live.delete(i); } continue; }
    let best = remaining[0], score = -Infinity;
    for (const i of remaining) { const value = degree(i, outs) - degree(i, ins); if (value > score) { best = i; score = value; } }
    head.push(best); live.delete(best);
  }
  const order = [...head, ...tail], position = new Map(order.map((i, p) => [i, p])), layer = ids.map(() => 0);
  for (const i of order) for (const [j] of outs[i]) if (position.get(j)! > position.get(i)!) layer[j] = Math.max(layer[j], layer[i] + 1);
  // Devices with no intra-space outputs that feed a downstream room sit on the
  // right exit column so their outgoing cables don't cross through the room.
  if (downstreamExits?.size) {
    const maxLayer = Math.max(0, ...layer);
    if (maxLayer > 0) ids.forEach((id, i) => { if (!outs[i].size && downstreamExits.has(id)) layer[i] = maxLayer; });
  }
  ids.forEach((id, i) => { rank[id] = layer[i]; });
};

/** Places components from cable topology while keeping each space contiguous. */
export const alignNodesForCables = (nodes: Node[], edges: Edge[], spaces: Space[] = []): Node[] => {
  if (!nodes.length) return [];
  const { nodeById: original, portByNodeId } = createGraphIndex(nodes);
  const geometry: AlignmentIndex['geometry'] = new Map(nodes.map(node => [node.id, { width: nodeWidth(node), height: nodeHeight(node), portY: new Map() }]));
  const groups = new Map<string, string[]>(), groupEdges = new Map<string, Edge[]>(), incident = new Map<string, Edge[]>();
  const categoryCounts = new Map<string, Map<CableCategory, number>>();
  for (const node of nodes) {
    const name = node.space || 'No space';
    (groups.get(name) ?? groups.set(name, []).get(name)!).push(node.id);
  }
  const declared = new Set(spaces.map(space => space.name));
  const names = [...spaces.map(space => space.name), ...[...groups.keys()].filter(name => !declared.has(name))];
  const memberships = names.map(name => groups.get(name) ?? []);
  const spaceOrder = new Map(names.map((name, i) => [name, i])), boundaryChanges = names.map(() => 0);
  const downstreamExits = new Set<string>();
  for (const edge of edges) {
    const source = original.get(edge.sourceNodeId), target = original.get(edge.targetNodeId);
    const sourcePort = portByNodeId.get(edge.sourceNodeId)?.get(edge.sourcePortId);
    const category = sourcePort && cableCategory(sourcePort);
    if (source && target) {
      const from = spaceOrder.get(source.space || 'No space')!, to = spaceOrder.get(target.space || 'No space')!;
      boundaryChanges[Math.min(from, to)]++;
      boundaryChanges[Math.max(from, to)]--;
      if (from < to) downstreamExits.add(source.id);
    }
    for (const [id, portId] of [[edge.sourceNodeId, edge.sourcePortId], [edge.targetNodeId, edge.targetPortId]]) {
      (incident.get(id) ?? incident.set(id, []).get(id)!).push(edge);
      const node = original.get(id), ports = geometry.get(id)?.portY;
      if (node && category) {
        const counts = categoryCounts.get(id) ?? new Map<CableCategory, number>();
        counts.set(category, (counts.get(category) ?? 0) + 1);
        categoryCounts.set(id, counts);
      }
      if (node && ports && !ports.has(portId)) ports.set(portId, portPosition({ ...node, position: { x: 0, y: 0 } }, portId).y);
    }
    if (source && target && (source.space || 'No space') === (target.space || 'No space')) {
      const name = source.space || 'No space';
      (groupEdges.get(name) ?? groupEdges.set(name, []).get(name)!).push(edge);
    }
  }
  let boundaryLanes = 0;
  const spaceGaps = boundaryChanges.map(change => cableCorridorGap(boundaryLanes += change));
  const rank: Record<string, number> = Object.create(null);
  memberships.forEach((ids, i) => layerRanks(ids, groupEdges.get(names[i]) ?? [], original, rank, downstreamExits));
  // ponytail: one dominant band per component; use joint port-aware layout if
  // mixed-device connections still dominate crossings. Never reorder its ports.
  const categories = new Map(nodes.map(node => {
    const counts = categoryCounts.get(node.id) ?? new Map<CableCategory, number>();
    if (!counts.size) for (const port of node.ports) {
      const category = cableCategory(port);
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
    const category = [...CABLE_CATEGORIES].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))[0];
    return [node.id, category];
  }));
  const bands: AlignmentIndex['bands'] = new Map();
  if (new Set(categories.values()).size > 1) {
    const heights = new Map<CableCategory, number>();
    for (const ids of memberships) {
      const columns = new Map<string, number>();
      for (const id of ids) {
        const category = categories.get(id)!, key = `${rank[id]}:${category}`;
        const height = (columns.get(key) ?? 0) + Math.ceil((geometry.get(id)!.height + AUTO_ALIGN_GAP) / GRID) * GRID;
        columns.set(key, height);
        heights.set(category, Math.max(heights.get(category) ?? 0, height));
      }
    }
    let top = Math.min(...nodes.map(node => snapToGrid(node.position.y)));
    for (const category of CABLE_CATEGORIES) {
      const height = heights.get(category);
      if (!height) continue;
      const railRoom = category === 'ethernet' ? Math.max(...nodes.filter(node => categories.get(node.id) === category).map(node => geometry.get(node.id)!.height)) + GRID * 3 : 0;
      const bottom = top + height - AUTO_ALIGN_GAP + Math.ceil(railRoom / GRID) * GRID;
      bands.set(category, { top, bottom });
      top = bottom + GRID * 3;
    }
  }
  let aligned = nodes.map(node => ({ ...node, position: snapXY(node.position) }));
  for (let pass = 0; pass < 4; pass++) {
    const next = new Map(aligned.map(node => [node.id, node]));
    names.forEach((name, i) => {
      const group = memberships[i].map(id => next.get(id)!);
      if (group.length) alignGroup(group, groupEdges.get(name) ?? [], next, { incident, ports: portByNodeId, geometry, rank, categories, bands });
    });
    const packed = packSpaces(next, memberships, geometry, spaceGaps);
    const stable = packed.length === aligned.length && packed.every((node, i) => node.id === aligned[i].id && samePosition(node.position, aligned[i].position));
    aligned = packed;
    if (stable) break;
  }
  return aligned;
};

const makeNode = (typeId: string, position: XY): Node => {
  const t = NODE_TYPES.find(n => n.id === typeId) ?? NODE_TYPES.find(n => n.id === 'generic-mixer')!;
  const bidirectional = t.defaultBidirectional?.flatMap(label => expandLabels([label])).map(label => ({ id: nanoid(8), label, side: 'bidirectional' as const, position: t.layout === 'ethernet-switch' ? 'bottom' as const : 'left' as const, signalType: templateSignal(label) })) ?? [];
  return {
    id: nanoid(8),
    label: t.label,
    category: t.category,
    headerColor: CATEGORY_COLORS[t.category] ?? CATEGORY_COLORS.Custom,
    catalogId: typeId,
    layout: t.layout,
    position: snapXY(position),
    ports: [...expandLabels(t.defaultInputs).map(x => port(x, t.layout === 'patchbay' ? 'bidirectional' : 'input', t.layout === 'patchbay' ? 'left' : undefined)), ...expandLabels(t.defaultOutputs).map(x => port(x, t.layout === 'patchbay' ? 'bidirectional' : 'output', t.layout === 'patchbay' ? 'right' : undefined)), ...bidirectional],
    notes: '',
  };
};

const exampleGraph = (): Snapshot => {
  const tf1 = makeNode('yamaha-tf1', { x: 80, y: 120 });
  const atem = makeNode('atem-4k8', { x: 430, y: 80 });
  const oria = makeNode('audient-oria', { x: 430, y: 300 });
  const edge = (a: Node, outLabel: string, b: Node, inLabel: string): Edge => ({
    id: nanoid(8),
    sourceNodeId: a.id,
    sourcePortId: a.ports.find(p => p.side === 'output' && p.label === outLabel)!.id,
    targetNodeId: b.id,
    targetPortId: b.ports.find(p => p.side === 'input' && p.label === inLabel)!.id,
  });
  return { nodes: [tf1, atem, oria], edges: [edge(tf1, 'DANTE OUT 1', oria, 'DANTE IN 1'), edge(oria, 'LINE OUT 1', tf1, 'CH 1 XLR'), edge(atem, 'SDI PGM', tf1, 'ST IN 1')], spaces: [], vlans: [] };
};

export const useCanvasStore = create<CanvasState>((set, get) => ({
  ...exampleGraph(),
  viewport: { x: 0, y: 0, zoom: 1 },
  routing: 'automatic',
  spaces: [{ name: 'TV set', color: '#c7d2fe' }, { name: 'Control room', color: '#bbf7d0' }],
  selectedNodeId: null,
  selectedEdgeId: null,
  selectedEdgeIds: [],
  selectedVlanId: null,
  selectedNodeIds: [],
  draggingNodeId: null,
  portLayer: 0,
  geometryRevision: 0,
  transaction: null,
  past: [],
  future: [],
  notice: null,
  clearNotice: () => set({ notice: null }),
  addNode: (type, position) => set(s => overLimit(s, 1, 0) ?? ({ ...withHistory(s), nodes: [...s.nodes, firstFree(makeNode(type, position), s.nodes)], geometryRevision: s.geometryRevision + 1 })),
  addCustomNode: (label, inputs, outputs, position, category = 'Custom', catalogId, bidirectional = [], emoji, requestedLayout) => set(s => {
    const refused = overLimit(s, 1, 0); if (refused) return refused;
    const layout = recognizedLayout(requestedLayout, category, catalogId);
    const directional = (items: typeof inputs, side: 'input' | 'output') => items.filter(Boolean).flatMap(x => {
      const capability = layout === 'patchbay' && (typeof x === 'string' || !x.position) ? 'bidirectional' : side;
      const position = layout === 'patchbay' ? side === 'input' ? 'left' : 'right' : undefined;
      return typeof x === 'string' ? expandLabels([x]).map(label => port(label, capability, position)) : [customPort({ ...x, position: position ?? x.position }, capability)];
    });
    const switchLabels = bidirectional.filter(Boolean).flatMap(x => typeof x === 'string' ? expandLabels([x]).map(label => ({ label, signalType: templateSignal(label), position: 'bottom' as const, groupId: undefined })) : [{ label: x.label, signalType: x.signalType, position: x.position ?? 'bottom' as const, groupId: x.groupId }]);
    const switchPorts = layout === 'ethernet-switch' ? switchLabels.map(({ label, signalType, position, groupId }) => ({ id: nanoid(8), label, side: 'bidirectional' as const, position, signalType, ...(groupId ? { groupId } : {}) })) : [];
    const node = { id: nanoid(8), label: label || 'Custom Device', category, headerColor: CATEGORY_COLORS[category] ?? CATEGORY_COLORS.Custom, emoji, catalogId, layout, position: snapXY(position), ports: [...directional(inputs, 'input'), ...directional(outputs, 'output'), ...(switchPorts.length ? switchPorts : bidirectional.filter(Boolean).flatMap(x => typeof x === 'string' ? expandLabels([x]).map(y => port(y, 'bidirectional', 'left')) : [customPort(x, 'bidirectional')]))], notes: '' };
    return { ...withHistory(s), nodes: [...s.nodes, firstFree(node, s.nodes)], geometryRevision: s.geometryRevision + 1 };
  }),
  pasteNodes: (copies, copiedEdges, offset) => set(s => {
    if (!copies.length) return s;
    const refused = overLimit(s, copies.length, copiedEdges.length); if (refused) return refused;
    const nodeIds = new Map<string, string>(), portIds = new Map<string, string>(), shifts = new Map<string, XY>();
    let occupied = s.nodes;
    const nodes = copies.map(copy => {
      const ports = copy.ports.map(port => ({ ...port, id: nanoid(8) }));
      copy.ports.forEach((port, i) => portIds.set(port.id, ports[i].id));
      const node = firstFree({ ...copy, id: nanoid(8), position: snapXY({ x: copy.position.x + offset.x, y: copy.position.y + offset.y }), ports }, occupied);
      nodeIds.set(copy.id, node.id);
      shifts.set(copy.id, { x: node.position.x - copy.position.x, y: node.position.y - copy.position.y });
      occupied = [...occupied, node];
      return node;
    });
    const edges = copiedEdges.flatMap(edge => {
      const sourceNodeId = nodeIds.get(edge.sourceNodeId), targetNodeId = nodeIds.get(edge.targetNodeId), sourcePortId = portIds.get(edge.sourcePortId), targetPortId = portIds.get(edge.targetPortId);
      const shift = shifts.get(edge.sourceNodeId)!;
      return sourceNodeId && targetNodeId && sourcePortId && targetPortId ? [{ ...edge, id: nanoid(8), sourceNodeId, targetNodeId, sourcePortId, targetPortId, waypoints: edge.waypoints?.map(point => ({ x: point.x + shift.x, y: point.y + shift.y })) }] : [];
    });
    return { ...withHistory(s), nodes: occupied, edges: [...s.edges, ...edges], selectedNodeId: nodes[0].id, selectedNodeIds: nodes.map(node => node.id), selectedEdgeId: null, selectedEdgeIds: [], selectedVlanId: null, geometryRevision: s.geometryRevision + 1 };
  }),
  importCanvas: data => set(s => {
    if (!data.nodes.length) return s;
    const refused = overLimit(s, data.nodes.length, data.edges.length); if (refused) return refused;
    const usedNames = new Set(s.spaces.map(space => space.name)), spaceNames = new Map<string, string>();
    const importedNames = [...new Set([...data.spaces.map(space => space.name), ...data.nodes.map(node => node.space).filter(Boolean) as string[]])];
    importedNames.forEach(name => spaceNames.set(name, uniqueSpaceName(name, usedNames)));
    const vlanIds = new Map<string, string>(), newVlans: Vlan[] = [];
    const existingByTag = new Map(s.vlans.map(vlan => [vlan.tag, vlan]));
    for (const vlan of data.vlans) {
      const existing = existingByTag.get(vlan.tag);
      const id = existing?.id ?? nanoid(8);
      vlanIds.set(vlan.id, id);
      if (!existing) { const imported = { ...vlan, id }; newVlans.push(imported); existingByTag.set(vlan.tag, imported); }
    }
    const nodeIds = new Map<string, string>(), portIds = new Map<string, string>();
    const minX = Math.min(...data.nodes.map(node => node.position.x)), minY = Math.min(...data.nodes.map(node => node.position.y));
    const dx = s.nodes.length ? Math.max(...s.nodes.map(node => node.position.x + nodeWidth(node))) + AUTO_ALIGN_GAP - minX : 0;
    const dy = s.nodes.length ? Math.min(...s.nodes.map(node => node.position.y)) - minY : 0;
    const nodes = data.nodes.map(copy => {
      const ports = copy.ports.map(item => ({ ...item, id: nanoid(8) }));
      copy.ports.forEach((item, i) => portIds.set(item.id, ports[i].id));
      const assignments = [...new Set((copy.vlanIds ?? []).flatMap(id => vlanIds.get(id) ?? []))];
      const node = { ...copy, id: nanoid(8), space: copy.space ? spaceNames.get(copy.space) : copy.space, vlanIds: assignments.length ? assignments : undefined, position: snapXY({ x: copy.position.x + dx, y: copy.position.y + dy }), ports };
      nodeIds.set(copy.id, node.id);
      return node;
    });
    const edges = data.edges.flatMap(edge => {
      const sourceNodeId = nodeIds.get(edge.sourceNodeId), targetNodeId = nodeIds.get(edge.targetNodeId), sourcePortId = portIds.get(edge.sourcePortId), targetPortId = portIds.get(edge.targetPortId);
      return sourceNodeId && targetNodeId && sourcePortId && targetPortId ? [{ ...edge, id: nanoid(8), sourceNodeId, targetNodeId, sourcePortId, targetPortId, waypoints: edge.waypoints?.map(point => ({ x: point.x + dx, y: point.y + dy })) }] : [];
    });
    const colors = new Map(data.spaces.map(space => [space.name, space.color]));
    const spaces = importedNames.map(name => ({ name: spaceNames.get(name)!, color: colors.get(name) ?? '#c7d2fe' }));
    return { ...withHistory(s), nodes: [...s.nodes, ...nodes], edges: [...s.edges, ...edges], spaces: [...s.spaces, ...spaces], vlans: [...s.vlans, ...newVlans], selectedNodeId: null, selectedEdgeId: null, selectedEdgeIds: [], selectedVlanId: null, selectedNodeIds: nodes.map(node => node.id), geometryRevision: s.geometryRevision + 1 };
  }),
  updateCatalogCategory: (catalogId, category, label) => set(s => {
    const templateLabel = NODE_TYPES.find(template => template.id === catalogId)?.label;
    let changed = false;
    const nodes = s.nodes.map(node => node.catalogId === catalogId || (!node.catalogId && (node.label === label || node.label === templateLabel)) ? (changed = true, { ...node, catalogId, category, layout: recognizedLayout(recognizedLayout(node.layout, node.category, node.catalogId), category, catalogId), headerColor: CATEGORY_COLORS[category] ?? CATEGORY_COLORS.Custom }) : node);
    return changed ? { ...withHistory(s), nodes, geometryRevision: s.geometryRevision + Number(nodes.some((node, i) => node.layout !== s.nodes[i].layout)) } : s;
  }),
  reassignCategory: (from, to) => set(s => {
    const nodes = s.nodes.map(node => node.category === from ? { ...node, category: to, layout: recognizedLayout(recognizedLayout(node.layout, node.category, node.catalogId), to, node.catalogId), headerColor: CATEGORY_COLORS[to] ?? CATEGORY_COLORS.Custom } : node);
    return nodes.some((node, i) => node !== s.nodes[i]) ? { ...withHistory(s), nodes, geometryRevision: s.geometryRevision + Number(nodes.some((node, i) => node.layout !== s.nodes[i].layout)) } : s;
  }),
  updateNode: (id, updates) => set(s => {
    const current = s.nodes.find(node => node.id === id);
    if (!current) return s;
    const candidate = { ...current, ...updates, position: updates.position ? snapXY(updates.position) : current.position };
    candidate.layout = recognizedLayout(candidate.layout ?? recognizedLayout(current.layout, current.category, current.catalogId), candidate.category, candidate.catalogId);
    const knownVlans = new Set(s.vlans.map(vlan => vlan.id));
    const assignments = hasEthernetPort(candidate) ? [...new Set((candidate.vlanIds ?? []).filter(vlanId => knownVlans.has(vlanId)))] : [];
    const next = { ...candidate, vlanIds: assignments.length ? assignments : undefined };
    const nodes = s.nodes.map(node => node.id === id ? next : node);
    if (JSON.stringify(current) === JSON.stringify(next)) return s;
    const geometryUpdate = !samePosition(current.position, next.position) || current.layout !== next.layout || current.ports !== next.ports || current.ethernetFace !== next.ethernetFace;
    if (!updates.ports) return { ...withHistory(s), nodes, geometryRevision: s.geometryRevision + Number(geometryUpdate) };
    const portIds = new Set(next.ports.map(item => item.id));
    const retained = s.edges.filter(edge => (edge.sourceNodeId !== id || portIds.has(edge.sourcePortId)) && (edge.targetNodeId !== id || portIds.has(edge.targetPortId)));
    const edges = followPortDirections(retained, current, next);
    return { ...withHistory(s), nodes, edges, ...edgeSelection(s.selectedEdgeIds, edges), geometryRevision: s.geometryRevision + Number(geometryUpdate || edges.length !== s.edges.length) };
  }),
  deleteNode: id => set(s => s.nodes.some(node => node.id === id) ? ({ ...withHistory(s), nodes: s.nodes.filter(n => n.id !== id), edges: s.edges.filter(e => e.sourceNodeId !== id && e.targetNodeId !== id), selectedNodeId: null, selectedNodeIds: [], selectedEdgeId: null, selectedEdgeIds: [], selectedVlanId: null, geometryRevision: s.geometryRevision + 1 }) : s),
  addEdge: (firstNodeId, firstPortId, secondNodeId, secondPortId) => {
    const s = get();
    if (firstNodeId === secondNodeId && firstPortId === secondPortId) return undefined;
    const firstNode = s.nodes.find(node => node.id === firstNodeId), secondNode = s.nodes.find(node => node.id === secondNodeId);
    const first = firstNode?.ports.find(item => item.id === firstPortId), second = secondNode?.ports.find(item => item.id === secondPortId);
    if (!firstNode || !secondNode || !first || !second) return undefined;
    if (!portsAreCompatible(first, second)) return `${first.label} and ${second.label} cannot be connected.`;
    const limit = canvasLimitError(s.nodes.length, s.edges.length + 1); if (limit) return limit;
    const forward = canConnect(first, second);
    const sourceNodeId = forward ? firstNodeId : secondNodeId, sourcePortId = forward ? firstPortId : secondPortId;
    const targetNodeId = forward ? secondNodeId : firstNodeId, targetPortId = forward ? secondPortId : firstPortId;
    const source = forward ? first : second, target = forward ? second : first;
    const sourceNode = forward ? firstNode : secondNode, targetNode = forward ? secondNode : firstNode;
    if (s.edges.some(edge => edge.sourceNodeId === sourceNodeId && edge.sourcePortId === sourcePortId && edge.targetNodeId === targetNodeId && edge.targetPortId === targetPortId)) return undefined;
    const touches = (edge: Edge, nodeId: string, portId: string) => (edge.sourceNodeId === nodeId && edge.sourcePortId === portId) || (edge.targetNodeId === nodeId && edge.targetPortId === portId);
    // An input takes exactly one cable, a bidirectional port one link. Refuse
    // instead of silently deleting the cable that is already there.
    if (s.edges.some(edge => edge.targetNodeId === targetNodeId && edge.targetPortId === targetPortId)
      || (target.side === 'bidirectional' && s.edges.some(edge => touches(edge, targetNodeId, targetPortId)))) {
      return `${targetNode.label} ${target.label} already has a cable. Delete or reconnect it first.`;
    }
    if (source.side === 'bidirectional' && s.edges.some(edge => touches(edge, sourceNodeId, sourcePortId))) {
      return `${sourceNode.label} ${source.label} already has a cable. Delete or reconnect it first.`;
    }
    const fanOut = s.edges.filter(edge => edge.sourceNodeId === sourceNodeId && edge.sourcePortId === sourcePortId).length + 1;
    const edges = [...s.edges, { id: nanoid(8), sourceNodeId, sourcePortId, targetNodeId, targetPortId }];
    set({ ...withHistory(s), edges, ...edgeSelection(s.selectedEdgeIds, edges), geometryRevision: s.geometryRevision + 1 });
    return fanOut > 1 ? `${sourceNode.label} ${source.label} now feeds ${fanOut} cables. Most signals need a splitter or distribution amplifier for that.` : undefined;
  },
  setEdgeWaypoints: (id, waypoints, snap = true) => set(s => {
    const edge = s.edges.find(item => item.id === id);
    if (!edge || waypoints.length > 256) return s;
    // The cable editor snaps moved pins itself; untouched off-grid corners must stay exact.
    const next = waypoints.filter(point => Number.isFinite(point.x) && Number.isFinite(point.y)).map(point => snap ? snapXY(point) : { x: point.x, y: point.y });
    if (JSON.stringify(edge.waypoints ?? []) === JSON.stringify(next)) return s;
    return { ...withHistory(s), edges: s.edges.map(item => item.id === id ? { ...item, waypoints: next } : item), geometryRevision: s.geometryRevision + 1 };
  }),
  resetEdgeRoute: id => set(s => {
    const edge = s.edges.find(item => item.id === id);
    return edge?.waypoints ? { ...withHistory(s), edges: s.edges.map(item => item.id === id ? { ...item, waypoints: undefined } : item), geometryRevision: s.geometryRevision + 1 } : s;
  }),
  reconnectEdges: (ids, end, nodeId, portId) => {
    const s = get(), result = reconnectCables(s.nodes, s.edges, ids, end, nodeId, portId);
    if (typeof result === 'string') return result;
    if (result.every((edge, i) => edge.sourceNodeId === s.edges[i].sourceNodeId && edge.sourcePortId === s.edges[i].sourcePortId
      && edge.targetNodeId === s.edges[i].targetNodeId && edge.targetPortId === s.edges[i].targetPortId)) return;
    set({ ...withHistory(s), edges: result, geometryRevision: s.geometryRevision + 1 });
  },
  deleteEdge: id => get().deleteEdges([id]),
  deleteEdges: ids => set(s => {
    const removing = new Set(ids), edges = s.edges.filter(edge => !removing.has(edge.id));
    return edges.length === s.edges.length ? s : { ...withHistory(s), edges, selectedEdgeId: null, selectedEdgeIds: [], geometryRevision: s.geometryRevision + 1 };
  }),
  setViewport: viewport => set({ viewport }),
  setRouting: routing => set(s => s.routing === routing ? s : { routing, geometryRevision: s.geometryRevision + 1 }),
  selectNode: (id, additive = false) => set(s => {
    if (!id) return { selectedNodeId: null, selectedEdgeId: null, selectedEdgeIds: [], selectedVlanId: null, selectedNodeIds: [] };
    if (!additive) return { selectedNodeId: id, selectedEdgeId: null, selectedEdgeIds: [], selectedVlanId: null, selectedNodeIds: [id] };
    const selectedNodeIds = s.selectedNodeIds.includes(id) ? s.selectedNodeIds.filter(nodeId => nodeId !== id) : [...s.selectedNodeIds, id];
    return { selectedNodeId: selectedNodeIds.length === 1 ? selectedNodeIds[0] : null, selectedEdgeId: null, selectedEdgeIds: [], selectedVlanId: null, selectedNodeIds };
  }),
  selectEdge: (id, additive = false) => {
    const ids = get().selectedEdgeIds;
    get().selectEdges(!id ? [] : !additive ? [id] : ids.includes(id) ? ids.filter(edgeId => edgeId !== id) : [...ids, id]);
  },
  selectEdges: ids => set(s => ({ ...edgeSelection(ids, s.edges), selectedNodeId: null, selectedVlanId: null, selectedNodeIds: [] })),
  selectVlan: id => set(s => id && !s.vlans.some(vlan => vlan.id === id) ? s : { selectedVlanId: id, selectedNodeId: null, selectedEdgeId: null, selectedEdgeIds: [], selectedNodeIds: [] }),
  selectAll: () => set(s => ({ selectedNodeIds: s.nodes.map(n => n.id), selectedNodeId: null, selectedEdgeId: null, selectedEdgeIds: [], selectedVlanId: null })),
  setDraggingNode: draggingNodeId => set({ draggingNodeId }),
  moveNodeTransient: (id, position) => set(s => {
    const snapped = snapXY(position), current = s.nodes.find(node => node.id === id);
    if (!current || samePosition(current.position, snapped)) return s;
    return { nodes: s.nodes.map(node => node.id === id ? { ...node, position: snapped } : node), geometryRevision: s.geometryRevision + 1 };
  }),
  finishNodeDrag: (id, pending) => set(s => {
    const current = s.nodes.find(node => node.id === id);
    if (!current) return { draggingNodeId: null, transaction: null };
    const desired = pending ? { ...current, position: snapXY(pending) } : current;
    const placed = firstFree(desired, s.nodes.filter(node => node.id !== id));
    const positionChanged = !samePosition(current.position, placed.position);
    const nodes = positionChanged ? s.nodes.map(node => node.id === id ? placed : node) : s.nodes;
    const document = { nodes, edges: s.edges, spaces: s.spaces, vlans: s.vlans };
    const committed = s.transaction && snapshotChanged(s.transaction, document);
    return {
      nodes, draggingNodeId: null, transaction: null,
      geometryRevision: s.geometryRevision + Number(positionChanged),
      ...(committed ? { past: [...s.past.slice(-49), s.transaction!], future: [] } : {}),
    };
  }),
  setPortLayer: portLayer => set({ portLayer }),
  beginTransaction: () => set(s => s.transaction ? s : { transaction: snap(s) }),
  commitTransaction: () => set(s => {
    if (!s.transaction) return s;
    const changed = snapshotChanged(s.transaction, snap(s));
    return changed ? { transaction: null, past: [...s.past.slice(-49), s.transaction], future: [] } : { transaction: null };
  }),
  cancelTransaction: () => set(s => s.transaction ? { ...s.transaction, transaction: null, draggingNodeId: null,
    geometryRevision: s.geometryRevision + Number(geometryChanged(s, s.transaction)) } : s),
  addSpace: name => set(s => name.trim() && !s.spaces.some(x => x.name === name.trim()) ? { ...withHistory(s), spaces: [...s.spaces, { name: name.trim(), color: '#c7d2fe' }] } : s),
  updateSpace: (name, updates) => set(s => {
    const current = s.spaces.find(space => space.name === name);
    if (!current || Object.entries(updates).every(([key, value]) => current[key as keyof Space] === value)) return s;
    return { ...withHistory(s), spaces: s.spaces.map(space => space.name === name ? { ...space, ...updates } : space), nodes: updates.name ? s.nodes.map(node => node.space === name ? { ...node, space: updates.name } : node) : s.nodes };
  }),
  moveSpace: (name, dx, dy) => set(s => {
    let changed = false;
    const nodes = s.nodes.map(node => {
      if (node.space !== name) return node;
      const position = snapXY({ x: node.position.x + dx, y: node.position.y + dy });
      if (samePosition(position, node.position)) return node;
      changed = true;
      return { ...node, position };
    });
    return changed ? { nodes, geometryRevision: s.geometryRevision + 1 } : s;
  }),
  deleteSpace: name => set(s => s.spaces.some(space => space.name === name) ? ({ ...withHistory(s), spaces: s.spaces.filter(space => space.name !== name), nodes: s.nodes.map(node => node.space === name ? { ...node, space: '' } : node) }) : s),
  addVlan: (tag, name, color = '#22c55e') => set(s => {
    const cleanName = name.trim();
    return Number.isInteger(tag) && tag >= 1 && tag <= 4094 && cleanName && !s.vlans.some(vlan => vlan.tag === tag)
      ? { ...withHistory(s), vlans: [...s.vlans, { id: nanoid(8), tag, name: cleanName, color }] }
      : s;
  }),
  updateVlan: (id, updates) => set(s => {
    const current = s.vlans.find(vlan => vlan.id === id);
    if (!current) return s;
    const tag = updates.tag ?? current.tag, name = updates.name?.trim() ?? current.name, color = updates.color ?? current.color;
    if (!Number.isInteger(tag) || tag < 1 || tag > 4094 || !name || s.vlans.some(vlan => vlan.id !== id && vlan.tag === tag)) return s;
    const next = { ...current, tag, name, color };
    return JSON.stringify(current) === JSON.stringify(next) ? s : { ...withHistory(s), vlans: s.vlans.map(vlan => vlan.id === id ? next : vlan) };
  }),
  deleteVlan: id => set(s => s.vlans.some(vlan => vlan.id === id) ? ({
    ...withHistory(s),
    vlans: s.vlans.filter(vlan => vlan.id !== id),
    nodes: s.nodes.map(node => {
      if (!node.vlanIds?.includes(id)) return node;
      const vlanIds = node.vlanIds.filter(vlanId => vlanId !== id);
      return { ...node, vlanIds: vlanIds.length ? vlanIds : undefined };
    }),
    selectedVlanId: s.selectedVlanId === id ? null : s.selectedVlanId,
  }) : s),
  setNodeVlanAssignment: (nodeId, vlanId, assigned) => set(s => {
    const node = s.nodes.find(item => item.id === nodeId);
    if (!node || !hasEthernetPort(node) || !s.vlans.some(vlan => vlan.id === vlanId)) return s;
    const current = node.vlanIds ?? [], vlanIds = assigned ? [...new Set([...current, vlanId])] : current.filter(id => id !== vlanId);
    if (current.length === vlanIds.length && current.every((id, i) => id === vlanIds[i])) return s;
    return { ...withHistory(s), nodes: s.nodes.map(item => item.id === nodeId ? { ...item, vlanIds: vlanIds.length ? vlanIds : undefined } : item) };
  }),
  autoAlign: () => set(s => {
    const nodes = alignNodesForCables(s.nodes, s.edges, s.spaces).map(node => ({ ...node, position: snapXY(node.position) }));
    const previous = new Map(s.nodes.map(node => [node.id, node]));
    const changed = nodes.some(node => !samePosition(node.position, previous.get(node.id)!.position));
    return changed
      ? { ...withHistory(s), nodes, selectedNodeId: null, selectedEdgeId: null, selectedEdgeIds: [], selectedVlanId: null, selectedNodeIds: [], geometryRevision: s.geometryRevision + 1 }
      : { selectedNodeId: null, selectedEdgeId: null, selectedEdgeIds: [], selectedVlanId: null, selectedNodeIds: [] };
  }),
  undo: () => set(s => {
    const prev = s.past.at(-1);
    return prev ? { ...prev, past: s.past.slice(0, -1), future: [snap(s), ...s.future], transaction: null, selectedNodeId: null, selectedEdgeId: null, selectedEdgeIds: [], selectedVlanId: null, selectedNodeIds: [], geometryRevision: s.geometryRevision + Number(geometryChanged(s, prev)) } : s;
  }),
  redo: () => set(s => {
    const next = s.future[0];
    return next ? { ...next, past: [...s.past, snap(s)].slice(-50), future: s.future.slice(1), transaction: null, selectedNodeId: null, selectedEdgeId: null, selectedEdgeIds: [], selectedVlanId: null, selectedNodeIds: [], geometryRevision: s.geometryRevision + Number(geometryChanged(s, next)) } : s;
  }),
  loadFromStorage: () => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { spaces?: unknown };
      const data = normalizeCanvasData(parsed, get().viewport);
      if (!data) return;
      const spaces = data.spaces.length ? data.spaces : [{ name: 'TV set', color: '#c7d2fe' }, { name: 'Control room', color: '#bbf7d0' }];
      set(s => ({ nodes: data.nodes.map(n => ({ ...n, position: snapXY(n.position), ports: n.ports.flatMap(p => expandLabels([p.label]).map((label, i) => ({ ...p, id: i ? nanoid(8) : p.id, label, signalType: p.signalType ?? templateSignal(label) }))) })), edges: data.edges, viewport: data.viewport, routing: documentRouting(data), spaces, vlans: data.vlans, selectedNodeId: null, selectedEdgeId: null, selectedEdgeIds: [], selectedVlanId: null, selectedNodeIds: [], past: [], future: [], transaction: null, geometryRevision: s.geometryRevision + 1 }));
    } catch { /* Ignore corrupt or unavailable browser storage. */ }
  },
  loadShared: input => {
    const data = normalizeCanvasData(input, get().viewport);
    if (!data) return;
    const nodes = data.nodes.map(node => ({ ...node, position: snapXY(node.position) }));
    set(s => ({ nodes, edges: data.edges, spaces: data.spaces, vlans: data.vlans, viewport: data.viewport, routing: documentRouting(data), selectedNodeId: null, selectedEdgeId: null, selectedEdgeIds: [], selectedVlanId: null, selectedNodeIds: [], past: [], future: [], transaction: null, geometryRevision: s.geometryRevision + 1 }));
  },
  saveToStorage: () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(canvasDataFromState(get())));
    } catch { /* Keep editing usable when browser storage is unavailable. */ }
  },
}));

export const addPort = (node: Node, side: Port['side']): Node => ({ ...node, ports: [...node.ports, { id: nanoid(8), label: side === 'input' ? 'NEW IN' : 'NEW OUT', side, signalType: 'analog_audio' as SignalType }] });
