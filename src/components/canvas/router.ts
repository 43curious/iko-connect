import type { XY } from '../../types/graph';
import type { CableCategory } from '../../graph/cableCategories';
import type { EdgeRouteInput, PortSide, Rect, RoutedEdge, RoutingScene, RoutingStats, CableCrossing } from './geometry';

/**
 * Two-phase orthogonal cable router.
 *
 * 1. Topology: every cable is routed over the cell graph of the scene
 *    (channel midlines between component boundaries, plus the cable's own
 *    connector leads and pins), minimising length plus a bend penalty.
 *    Cables never block each other, so a cable is never dropped while any
 *    obstacle-free path exists, and cables with the same start/end choose
 *    the same channel, which forms bundles. A negotiated-congestion pass
 *    (PathFinder-style) then reroutes, in id order, cables that use channels
 *    holding more cables than lanes or that share another cable's fixed
 *    connector run. Results depend only on the input set, never its order.
 * 2. Nudging: runs that share (or nearly share) a channel line are ordered
 *    to minimise crossings and collinear overlaps, keeping categories
 *    together on ties, and spread at the lane pitch inside the free space
 *    of that channel.
 *
 * Only if a connector lead itself is buried inside another component does a
 * cable fall back to a simple orthogonal path, which is returned with
 * `blocked: true` so the editor can flag it instead of hiding it.
 */

export type RouterOptions = {
  portMargin: number;
  laneSpacing: number;
  /** Extra spacing between adjacent runs of different cable categories. */
  categorySpacing: number;
  bendPenalty: number;
  /** Upper bound on A* expansions per cable leg before falling back. */
  maxExpansions: number;
  /** Rip-up-and-reroute passes for channels holding more cables than lanes. */
  congestionIterations: number;
  stats?: RoutingStats;
};

type Dir = 0 | 1 | 2 | 3; // east, south, west, north
const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
const opposite = (d: Dir) => ((d + 2) % 4) as Dir;

const faceDir = (side: PortSide): Dir => side === 'north' ? 3 : side === 'south' ? 1 : side === 'input' || side === 'west' ? 2 : 0;
const samePoint = (a: XY, b: XY) => a.x === b.x && a.y === b.y;

const insideRect = (p: XY, r: Rect) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;
const segmentHitsRect = (a: XY, b: XY, r: Rect) => a.x === b.x
  ? a.x > r.x && a.x < r.x + r.w && Math.max(a.y, b.y) > r.y && Math.min(a.y, b.y) < r.y + r.h
  : a.y > r.y && a.y < r.y + r.h && Math.max(a.x, b.x) > r.x && Math.min(a.x, b.x) < r.x + r.w;

/** Remove duplicates and collinear interior points, keeping `keep` points. */
const simplify = (points: XY[], keep?: (p: XY) => boolean) => {
  const out: XY[] = [];
  for (const p of points) {
    if (out.length && samePoint(out.at(-1)!, p)) continue;
    while (out.length >= 2) {
      const a = out.at(-2)!, b = out.at(-1)!;
      if (!((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y)) || keep?.(b)) break;
      // A collinear reversal is a real U-turn; never fold it away.
      if ((b.x - a.x) * (p.x - b.x) < 0 || (b.y - a.y) * (p.y - b.y) < 0) break;
      out.pop();
    }
    out.push(p);
  }
  return out;
};

/** Sorted, de-duplicated channel coordinates for one axis. */
const channelLines = (bounds: number[], ring: number, pitch: number) => {
  const sorted = [...new Set(bounds)].sort((a, b) => a - b);
  const lines: number[] = [];
  if (!sorted.length) return lines;
  lines.push(Math.floor((sorted[0] - ring) / pitch) * pitch);
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i];
    const mid = Math.round((a + b) / 2 / pitch) * pitch;
    lines.push(mid > a && mid < b ? mid : (a + b) / 2);
  }
  lines.push(Math.ceil((sorted.at(-1)! + ring) / pitch) * pitch);
  return lines;
};

const withExtras = (lines: number[], extras: number[]) => {
  if (!extras.length) return lines;
  return [...new Set([...lines, ...extras])].sort((a, b) => a - b);
};

class Heap {
  private items: number[] = [];
  private keys: number[] = [];
  get size() { return this.items.length; }
  push(item: number, key: number) {
    const items = this.items, keys = this.keys;
    let i = items.length;
    items.push(item); keys.push(key);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent] <= key) break;
      items[i] = items[parent]; keys[i] = keys[parent];
      i = parent;
    }
    items[i] = item; keys[i] = key;
  }
  pop(): number {
    const items = this.items, keys = this.keys, top = items[0];
    const item = items.pop()!, key = keys.pop()!;
    if (items.length) {
      let i = 0;
      for (;;) {
        const left = i * 2 + 1, right = left + 1;
        let smallest = i, smallestKey = key;
        if (left < items.length && keys[left] < smallestKey) { smallest = left; smallestKey = keys[left]; }
        if (right < items.length && keys[right] < smallestKey) smallest = right;
        if (smallest === i) break;
        items[i] = items[smallest]; keys[i] = keys[smallest];
        i = smallest;
      }
      items[i] = item; keys[i] = key;
    }
    return top;
  }
}

type SceneLines = { xLines: number[]; yLines: number[]; xBounds: number[]; yBounds: number[]; sharedX: Set<number>; sharedY: Set<number> };
type Scene = RoutingScene & SceneLines;
const sceneLines = new WeakMap<RoutingScene, SceneLines>();
const sortedUnique = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);
const linesFor = (scene: RoutingScene, pitch: number): Scene => {
  let lines = sceneLines.get(scene);
  if (!lines) {
    const ring = 24;
    const xBounds = sortedUnique(scene.obstacleRects.flatMap(r => [r.x, r.x + r.w]));
    const yBounds = sortedUnique(scene.obstacleRects.flatMap(r => [r.y, r.y + r.h]));
    const xLines = channelLines(xBounds, ring, pitch), yLines = channelLines(yBounds, ring, pitch);
    lines = { xLines, yLines, xBounds, yBounds, sharedX: new Set(xLines), sharedY: new Set(yLines) };
    sceneLines.set(scene, lines);
  }
  return { ...scene, ...lines };
};

// ------------------------------------------------------------ congestion --

const BUCKET = 32;
const STRIP = 64;
/** Cost per pixel and per cable above a channel's lane capacity. */
const OVERFLOW_COST = 0.5;
const HISTORY_STEP = 0.25;
/** Cost per pixel for sharing a line with another cable's fixed connector run. */
const EXCLUSIVE_COST = 4;
/** Soft cost per perpendicular cable crossed, breaking ties away from dense bundles. */
const CROSSING_COST = 24;
type Usage = { capacity: number; nets: Map<string, number>; fixed: Map<string, number> };
type SegEntry = { line: number; lo: number; hi: number; net: string; count: number };

/**
 * Lane usage per channel line in 32px buckets, plus perpendicular segment
 * strips for crossing awareness. Channel capacity is measured locally from
 * obstacles overlapping each bucket's span divided by the lane pitch. Routing
 * charges for buckets that would exceed capacity (PathFinder-style negotiated
 * congestion) and adds a soft penalty for perpendicular crossings.
 */
class Congestion {
  private readonly usage = new Map<number, Usage>();
  private readonly history = new Map<number, number>();
  private readonly capacities = new Map<number, number>();
  private readonly vObstacleStrips = new Map<number, Rect[]>();
  private readonly hObstacleStrips = new Map<number, Rect[]>();
  private readonly hSegs = new Map<number, SegEntry[]>();
  private readonly vSegs = new Map<number, SegEntry[]>();
  private readonly segIndex = new Map<string, { list: SegEntry[]; entry: SegEntry }>();
  crossingWeight = 0;
  constructor(private readonly scene: Scene, private readonly lane: number) {
    for (const rect of scene.obstacleRects) {
      for (let s = Math.floor(rect.y / STRIP), last = Math.floor((rect.y + rect.h) / STRIP); s <= last; s++) {
        (this.vObstacleStrips.get(s) ?? this.vObstacleStrips.set(s, []).get(s)!).push(rect);
      }
      for (let s = Math.floor(rect.x / STRIP), last = Math.floor((rect.x + rect.w) / STRIP); s <= last; s++) {
        (this.hObstacleStrips.get(s) ?? this.hObstacleStrips.set(s, []).get(s)!).push(rect);
      }
    }
  }

  private capacity(key: number, vertical: boolean, line: number, bucket: number) {
    let capacity = this.capacities.get(key);
    if (capacity === undefined) {
      const spanLo = bucket * BUCKET, spanHi = spanLo + BUCKET;
      const strips = vertical ? this.vObstacleStrips : this.hObstacleStrips;
      let min = -Infinity, max = Infinity;
      const strip = Math.floor(spanLo / STRIP);
      for (const rect of strips.get(strip) ?? []) {
        const [start, end, near, far] = vertical ? [rect.y, rect.y + rect.h, rect.x, rect.x + rect.w] : [rect.x, rect.x + rect.w, rect.y, rect.y + rect.h];
        if (end <= spanLo || start >= spanHi) continue;
        if (far <= line) min = Math.max(min, far);
        else if (near >= line) max = Math.min(max, near);
        else { min = line; max = line; break; }
      }
      const width = max - min;
      capacity = Math.max(1, Math.floor(width / this.lane) - 1);
      this.capacities.set(key, capacity);
    }
    return capacity;
  }

  private static key(vertical: boolean, line: number, bucket: number) {
    return ((Math.round(line * 2) + 4_000_000) * 400_000 + bucket + 200_000) * 2 + (vertical ? 1 : 0);
  }

  private forEachBucket(a: XY, b: XY, visit: (key: number, vertical: boolean, line: number, bucket: number, overlap: number) => void) {
    const vertical = a.x === b.x, line = vertical ? a.x : a.y;
    const lo = vertical ? Math.min(a.y, b.y) : Math.min(a.x, b.x), hi = vertical ? Math.max(a.y, b.y) : Math.max(a.x, b.x);
    if (hi <= lo) return;
    for (let bucket = Math.floor(lo / BUCKET), last = Math.floor((hi - 1) / BUCKET); bucket <= last; bucket++) {
      const start = bucket * BUCKET;
      const overlap = Math.min(hi, start + BUCKET) - Math.max(lo, start);
      visit(Congestion.key(vertical, line, bucket), vertical, line, bucket, overlap);
    }
  }

  private updateSeg(a: XY, b: XY, net: string, sign: 1 | -1) {
    const vertical = a.x === b.x, line = vertical ? a.x : a.y;
    const lo = vertical ? Math.min(a.y, b.y) : Math.min(a.x, b.x), hi = vertical ? Math.max(a.y, b.y) : Math.max(a.x, b.x);
    if (hi <= lo) return;
    const segKey = `${vertical ? 1 : 0}\u0000${net}\u0000${line},${lo},${hi}`;
    const existing = this.segIndex.get(segKey);
    if (existing) {
      existing.entry.count += sign;
      if (existing.entry.count <= 0) {
        const idx = existing.list.indexOf(existing.entry);
        if (idx >= 0) {
          const last = existing.list.pop()!;
          if (idx < existing.list.length) existing.list[idx] = last;
        }
        this.segIndex.delete(segKey);
      }
    } else if (sign > 0) {
      const strips = vertical ? this.vSegs : this.hSegs;
      const strip = Math.floor(line / STRIP);
      const list = strips.get(strip) ?? strips.set(strip, []).get(strip)!;
      const entry: SegEntry = { line, lo, hi, net, count: 1 };
      list.push(entry);
      this.segIndex.set(segKey, { list, entry });
    }
  }

  /** Add or remove a route. Its first and last runs end on connectors and can never be nudged aside. */
  update(points: XY[], net: string, sign: 1 | -1) {
    const bump = (map: Map<string, number>) => {
      const count = (map.get(net) ?? 0) + sign;
      if (count > 0) map.set(net, count); else map.delete(net);
    };
    for (let i = 0; i < points.length - 1; i++) {
      const terminal = i === 0 || i === points.length - 2;
      this.updateSeg(points[i], points[i + 1], net, sign);
      this.forEachBucket(points[i], points[i + 1], (key, vertical, line, bucket) => {
        let entry = this.usage.get(key);
        if (!entry) { if (sign < 0) return; entry = { capacity: this.capacity(key, vertical, line, bucket), nets: new Map(), fixed: new Map() }; this.usage.set(key, entry); }
        bump(entry.nets);
        if (terminal) bump(entry.fixed);
      });
    }
  }

  private static overflow(entry: Usage) {
    return Math.max(0, entry.nets.size - entry.capacity) + (entry.fixed.size && entry.nets.size > 1 ? entry.nets.size - 1 : 0);
  }

  segmentCrossings(a: XY, b: XY, net: string) {
    const vertical = a.x === b.x, line = vertical ? a.x : a.y;
    const lo = vertical ? Math.min(a.y, b.y) : Math.min(a.x, b.x), hi = vertical ? Math.max(a.y, b.y) : Math.max(a.x, b.x);
    if (hi <= lo) return 0;
    const perp = vertical ? this.hSegs : this.vSegs;
    let count = 0;
    for (let s = Math.floor(lo / STRIP), last = Math.floor(hi / STRIP); s <= last; s++) {
      const list = perp.get(s);
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const seg = list[i];
        if (seg.net !== net && seg.line > lo && seg.line < hi && line > seg.lo && line < seg.hi) count++;
      }
    }
    return count;
  }

  routeCrossings(points: XY[], net: string) {
    let total = 0;
    for (let i = 0; i < points.length - 1; i++) total += this.segmentCrossings(points[i], points[i + 1], net);
    return total;
  }

  sharedLength(points: XY[], net: string) {
    let shared = 0;
    for (let i = 0; i < points.length - 1; i++) {
      this.forEachBucket(points[i], points[i + 1], (key, _vertical, _line, _bucket, overlap) => {
        const entry = this.usage.get(key);
        if (entry && entry.nets.size - (entry.nets.has(net) ? 1 : 0) > 0) shared += overlap;
      });
    }
    return shared;
  }

  cost(a: XY, b: XY, net: string) {
    let extra = 0;
    this.forEachBucket(a, b, (key, _vertical, _line, _bucket, overlap) => {
      const entry = this.usage.get(key), history = this.history.get(key) ?? 0;
      if (!entry && !history) return;
      const others = entry ? entry.nets.size - (entry.nets.has(net) ? 1 : 0) : 0;
      const over = entry ? Math.max(0, others + 1 - entry.capacity) : 0;
      const exclusive = entry ? entry.fixed.size - (entry.fixed.has(net) ? 1 : 0) : 0;
      extra += overlap * (OVERFLOW_COST * over + EXCLUSIVE_COST * exclusive + history);
    });
    if (this.crossingWeight) {
      const crossings = this.segmentCrossings(a, b, net);
      if (crossings) extra += crossings * this.crossingWeight;
    }
    return extra;
  }

  /** Raise the history cost of overflowing buckets; returns them. */
  overflowed() {
    const keys = new Set<number>();
    for (const [key, entry] of this.usage) {
      const over = Congestion.overflow(entry);
      if (!over) continue;
      keys.add(key);
      this.history.set(key, (this.history.get(key) ?? 0) + HISTORY_STEP * over);
    }
    return keys;
  }

  touches(points: XY[], keys: Set<number>) {
    let found = false;
    for (let i = 0; i < points.length - 1 && !found; i++) this.forEachBucket(points[i], points[i + 1], key => { found ||= keys.has(key); });
    return found;
  }
}

type Leg = { points: XY[]; arrival: Dir };
/** Per-pixel surcharge for running along a cable's own anchor lines instead of shared channels. */
const BUNDLE_COST = 0.5;
const OWN_LINE_COST = 0.05;

/**
 * Lazy A* over the channel lattice. States are (x index, y index, heading);
 * a bend costs `bendPenalty`, U-turns are forbidden.
 */
/** Per-cable search preferences. */
type SearchContext = {
  /** The cable leaves or enters a left/right face (else top/bottom). */
  sideFaces: boolean;
  net: string;
  congestion?: Congestion;
  /** Shared lines used by the cable's bundle leader ("v<x>"/"h<y>"). */
  corridor?: Set<string>;
};

const searchLeg = (start: XY, startDir: Dir | null, goal: XY, goalDir: Dir | null, scene: Scene, extrasX: number[], extrasY: number[], options: RouterOptions, context: SearchContext): Leg | undefined => {
  const xs = withExtras(scene.xLines, extrasX), ys = withExtras(scene.yLines, extrasY);
  const xIndex = new Map(xs.map((v, i) => [v, i])), yIndex = new Map(ys.map((v, i) => [v, i]));
  const sx = xIndex.get(start.x), sy = yIndex.get(start.y), gx = xIndex.get(goal.x), gy = yIndex.get(goal.y);
  if (sx === undefined || sy === undefined || gx === undefined || gy === undefined) return;
  if (options.stats) options.stats.searches++;
  const nx = xs.length, ny = ys.length, B = options.bendPenalty;
  // Tie-breaker: prefer shared channel lines over this cable's own anchor
  // lines, so parallel cables bend in the same channel and form bundles.
  // Only runs across the connector faces count: vertical runs for side
  // connectors, horizontal runs for top/bottom connectors.
  const { sharedX, sharedY } = scene;
  // A cable may always run along its own connector rows/columns.
  const startX = start.x, startY = start.y, goalX = goal.x, goalY = goal.y;
  const key = (ix: number, iy: number, d: number) => ((iy * nx + ix) << 2) | d;
  const stateCount = nx * ny * 4;
  const flat = stateCount <= 262_144;
  const bestArr = flat ? new Float64Array(stateCount).fill(Infinity) : undefined;
  const parentArr = flat ? new Int32Array(stateCount).fill(-1) : undefined;
  const closedArr = flat ? new Uint8Array(stateCount) : undefined;
  const bestMap = flat ? undefined : new Map<number, number>();
  const parentMap = flat ? undefined : new Map<number, number>();
  const closedMap = flat ? undefined : new Set<number>();
  const getBest = (k: number) => bestArr ? bestArr[k] : (bestMap!.get(k) ?? Infinity);
  const setBest = (k: number, v: number) => { if (bestArr) bestArr[k] = v; else bestMap!.set(k, v); };
  const getParent = (k: number) => {
    if (parentArr) { const p = parentArr[k]; return p < 0 ? undefined : p; }
    return parentMap!.get(k);
  };
  const setParent = (k: number, p: number) => { if (parentArr) parentArr[k] = p; else parentMap!.set(k, p); };
  const isClosed = (k: number) => closedArr ? closedArr[k] !== 0 : closedMap!.has(k);
  const markClosed = (k: number) => { if (closedArr) closedArr[k] = 1; else closedMap!.add(k); };
  const heap = new Heap();
  const heuristic = (ix: number, iy: number, d: Dir) => {
    const dx = goalX - xs[ix], dy = goalY - ys[iy];
    let bends = 0;
    if (dx && dy) {
      const xDir: Dir = dx > 0 ? 0 : 2, yDir: Dir = dy > 0 ? 1 : 3;
      if (d !== xDir && d !== yDir) bends = 2;
      else if (goalDir !== null && goalDir !== (d === xDir ? yDir : xDir)) bends = 2;
      else bends = 1;
    } else if (dx || dy) {
      // Collinear with the goal but heading elsewhere needs at least a bend.
      const along: Dir = dx > 0 ? 0 : dx < 0 ? 2 : dy > 0 ? 1 : 3;
      if (along === d) bends = goalDir === null || goalDir === along ? 0 : goalDir === opposite(along) ? 2 : 1;
      else if (along === opposite(d)) bends = 2;
      else bends = goalDir === opposite(along) ? 2 : 1;
    } else if (goalDir !== null && d === opposite(goalDir)) {
      bends = 2;
    }
    return Math.abs(dx) + Math.abs(dy) + B * bends;
  };
  // Memoize point-in-obstacle checks per lattice cell (0 = unknown, 1 = free, -1 = blocked).
  const freeCache = new Int8Array(nx * ny);
  const free = (ix: number, iy: number) => {
    const idx = iy * nx + ix;
    const cached = freeCache[idx];
    if (cached) return cached > 0;
    const ok = !scene.obstacleIndex.hitsPoint(xs[ix], ys[iy]);
    freeCache[idx] = ok ? 1 : -1;
    return ok;
  };
  const initialDirs: Dir[] = startDir === null ? [0, 1, 2, 3] : [startDir];
  for (const d of initialDirs) {
    const k = key(sx, sy, d);
    setBest(k, 0);
    heap.push(k, heuristic(sx, sy, d));
  }
  let expansions = 0;
  const segA: XY = { x: 0, y: 0 }, segB: XY = { x: 0, y: 0 };
  while (heap.size) {
    const current = heap.pop();
    if (isClosed(current)) continue; // stale duplicate entry
    markClosed(current);
    const d = (current & 3) as Dir, cell = current >> 2, ix = cell % nx, iy = (cell - ix) / nx;
    const g = getBest(current);
    if (ix === gx && iy === gy && (goalDir === null || d !== opposite(goalDir))) {
      const states: number[] = [current];
      for (let k = getParent(current); k !== undefined; k = getParent(k)) states.push(k);
      const points = states.reverse().map(k => { const c = k >> 2, x = c % nx; return { x: xs[x], y: ys[(c - x) / nx] }; });
      if (options.stats) options.stats.expandedStates += expansions;
      return { points: simplify(points), arrival: d };
    }
    if (++expansions > options.maxExpansions) break;
    const ax = xs[ix], ay = ys[iy];
    for (let turn = 0; turn < 3; turn++) {
      const nd = (turn === 0 ? d : turn === 1 ? (d + 1) & 3 : (d + 3) & 3) as Dir;
      const tx: number = ix + DX[nd], ty: number = iy + DY[nd];
      if (tx < 0 || ty < 0 || tx >= nx || ty >= ny) continue;
      const bx = xs[tx], by = ys[ty];
      if (scene.obstacleIndex.hitsCoords(ax, ay, bx, by) || !free(tx, ty)) continue;
      const length = Math.abs(bx - ax) + Math.abs(by - ay);
      const horizontalStep = nd === 0 || nd === 2;
      const shared = horizontalStep ? sharedY.has(ay) : sharedX.has(ax);
      const own = !shared && (horizontalStep ? !context.sideFaces : context.sideFaces);
      let cost = g + length + (own ? length * OWN_LINE_COST : 0) + (nd === d ? 0 : B);
      // Bundle members pay to leave the corridor their leader chose.
      if (context.corridor && shared && !(horizontalStep ? (ay === startY || ay === goalY) : (ax === startX || ax === goalX))
        && !context.corridor.has(horizontalStep ? `h${ay}` : `v${ax}`)) cost += length * BUNDLE_COST;
      if (context.congestion) {
        segA.x = ax; segA.y = ay; segB.x = bx; segB.y = by;
        cost += context.congestion.cost(segA, segB, context.net);
      }
      if (tx === gx && ty === gy && goalDir !== null && nd !== goalDir && nd !== opposite(goalDir)) cost += B;
      const k = key(tx, ty, nd);
      if (isClosed(k) || cost >= getBest(k)) continue;
      setBest(k, cost); setParent(k, current);
      heap.push(k, cost + heuristic(tx, ty, nd));
    }
  }
  if (options.stats) options.stats.expandedStates += expansions;
};

export const leadPoint = (point: XY, side: PortSide, margin: number, own?: Rect): XY => {
  const d = faceDir(side);
  if (d === 0) return { x: Math.max(point.x + margin, own ? own.x + own.w + 4 : -Infinity), y: point.y };
  if (d === 2) return { x: Math.min(point.x - margin, own ? own.x - 4 : Infinity), y: point.y };
  if (d === 1) return { x: point.x, y: Math.max(point.y + margin, own ? own.y + own.h + 4 : -Infinity) };
  return { x: point.x, y: Math.min(point.y - margin, own ? own.y - 4 : Infinity) };
};

const fallbackPath = (edge: EdgeRouteInput, sourceLead: XY, targetLead: XY) => {
  const points = [edge.source, sourceLead];
  const anchors = [...(edge.waypoints ?? []), targetLead, edge.target];
  for (const p of anchors) {
    const last = points.at(-1)!;
    if (last.x !== p.x && last.y !== p.y) points.push({ x: p.x, y: last.y });
    points.push(p);
  }
  return simplify(points);
};

type Topology = { edge: EdgeRouteInput; points: XY[]; blocked: boolean; pins: Set<string> };
/** Cables leaving one connector form one net and may share a trunk. */
const netOf = (edge: EdgeRouteInput) => `${edge.sourceNodeId}\u0000${edge.source.x},${edge.source.y}`;

/** The connector lead, shortened to the component edge when another component crowds it. */
const clearLead = (point: XY, side: PortSide, ownerId: string, scene: Scene, margin: number) => {
  const own = scene.obstacleByNodeId.get(ownerId);
  const blocked = (lead: XY) => scene.obstacleIndex.nearby({ a: point, b: lead }).some(rect => rect !== own && (segmentHitsRect(point, lead, rect) || insideRect(lead, rect)));
  const preferred = leadPoint(point, side, margin, own);
  if (!blocked(preferred)) return preferred;
  const shortest = leadPoint(point, side, 0, own);
  if (!blocked(shortest)) return shortest;
  if (own) {
    const d = faceDir(side);
    const flush: XY = d === 0 ? { x: own.x + own.w, y: point.y }
      : d === 2 ? { x: own.x, y: point.y }
      : d === 1 ? { x: point.x, y: own.y + own.h }
      : { x: point.x, y: own.y };
    if (!samePoint(flush, point) && !blocked(flush)) return flush;
  }
  return preferred;
};

const routeTopology = (edge: EdgeRouteInput, scene: Scene, options: RouterOptions, congestion?: Congestion, corridor?: Set<string>): Topology => {
  const sourceSide = edge.sourceSide ?? 'output', targetSide = edge.targetSide ?? 'input';
  const sourceLead = clearLead(edge.source, sourceSide, edge.sourceNodeId, scene, options.portMargin);
  const targetLead = clearLead(edge.target, targetSide, edge.targetNodeId, scene, options.portMargin);
  const pins = (edge.waypoints ?? []).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
  const pinKeys = new Set(pins.map(p => `${p.x},${p.y}`));
  const anchors = [sourceLead, ...pins, targetLead];
  // Lines through the anchors, plus a margin around them so a detour exists
  // even in a scene without components.
  const DETOUR = 48;
  const around = (v: number) => [v, v - DETOUR, v + DETOUR];
  const extrasX = anchors.flatMap(p => around(p.x)), extrasY = anchors.flatMap(p => around(p.y));
  const outward = faceDir(sourceSide), inward = opposite(faceDir(targetSide));
  const sideFaces = outward === 0 || outward === 2 || inward === 0 || inward === 2;
  const points: XY[] = [edge.source, sourceLead];
  let heading: Dir | null = outward;
  for (let i = 1; i < anchors.length; i++) {
    const last = i === anchors.length - 1;
    const leg = searchLeg(anchors[i - 1], heading, anchors[i], last ? inward : null, scene, extrasX, extrasY, options, { sideFaces, net: netOf(edge), congestion, corridor });
    if (!leg) return { edge, points: fallbackPath({ ...edge, waypoints: pins }, sourceLead, targetLead), blocked: true, pins: pinKeys };
    points.push(...leg.points.slice(1));
    heading = leg.arrival;
  }
  points.push(edge.target);
  return { edge, points: simplify(points, p => pinKeys.has(`${p.x},${p.y}`)), blocked: false, pins: pinKeys };
};

// ---------------------------------------------------------------- nudging --

type Run = {
  route: number;
  index: number; // segment index: points[index] → points[index + 1]
  vertical: boolean;
  line: number;
  lo: number;
  hi: number;
  /** Direction (-1/+1 across the line) of the neighbouring segments at the lo and hi ends. */
  ends: [number, number];
  net: string;
  category: CableCategory | undefined;
  fixed: boolean;
  /** Allowed range across the line, keeping connector stubs from folding back. */
  min: number;
  max: number;
};

const runsOf = (routeIndex: number, topology: Topology): Run[] => {
  const { points, edge, pins } = topology;
  const runs: Run[] = [];
  const net = netOf(edge);
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1], vertical = a.x === b.x;
    const line = vertical ? a.x : a.y;
    const across = (p: XY | undefined, q: XY) => p ? Math.sign(vertical ? p.x - q.x : p.y - q.y) : 0;
    const aEnd = across(points[i - 1], a), bEnd = across(points[i + 2], b);
    const aFirst = vertical ? a.y <= b.y : a.x <= b.x;
    // Connector stubs and pinned runs never move; everything else may.
    const fixed = i === 0 || i === points.length - 2 || pins.has(`${a.x},${a.y}`) || pins.has(`${b.x},${b.y}`);
    let min = -Infinity, max = Infinity;
    for (const terminal of [i === 1 ? points[0] : undefined, i === points.length - 3 ? points.at(-1) : undefined]) {
      if (!terminal) continue;
      const port = vertical ? terminal.x : terminal.y;
      if (port < line) min = Math.max(min, port + MIN_STUB);
      else if (port > line) max = Math.min(max, port - MIN_STUB);
    }
    runs.push({
      route: routeIndex, index: i, vertical, line,
      lo: vertical ? Math.min(a.y, b.y) : Math.min(a.x, b.x), hi: vertical ? Math.max(a.y, b.y) : Math.max(a.x, b.x),
      ends: aFirst ? [aEnd, bEnd] : [bEnd, aEnd], net, category: edge.category, fixed, min, max,
    });
  }
  return runs;
};

const MIN_STUB = 12;

const OVERLAP_COST = 16;
/** A stub at `v` that passes a run spanning lo..hi: crossing inside, overlap at its ends. */
const passCost = (v: number, lo: number, hi: number) => v > lo && v < hi ? 1 : v === lo || v === hi ? OVERLAP_COST : 0;

/** Crossings (and collinear overlaps) caused by placing run `a` on the low side of run `b`. */
const crossingsIfBelow = (a: Run, b: Run) => {
  let cost = 0;
  // a's stubs heading towards higher coordinates pass b's line…
  if (a.ends[0] > 0) cost += passCost(a.lo, b.lo, b.hi);
  if (a.ends[1] > 0) cost += passCost(a.hi, b.lo, b.hi);
  // …and b's stubs heading towards lower coordinates pass a's line.
  if (b.ends[0] < 0) cost += passCost(b.lo, a.lo, a.hi);
  if (b.ends[1] < 0) cost += passCost(b.hi, a.lo, a.hi);
  return cost;
};

type Track = { runs: Run[]; lead: Run; fixed: boolean; lo: number; hi: number; line: number };

/**
 * Order two runs that share a channel by walking both routes away from one
 * end while they keep sharing corners, then deciding from how they diverge
 * (libavoid-style). Returns -1 when `a` belongs on the low side of `b`, 1 for
 * the high side, 0 when the walk cannot decide.
 */
const walkOrder = (a: Run, b: Run, end: 0 | 1, topologies: Topology[]) => {
  const pa = topologies[a.route].points, pb = topologies[b.route].points;
  const endPoint = (points: XY[], k: number) => {
    const p = points[k], q = points[k + 1], aIsLo = p.x === q.x ? p.y <= q.y : p.x <= q.x;
    return (end === 0) === aIsLo ? k : k + 1;
  };
  let ka = a.index, kb = b.index, ia = endPoint(pa, ka), ib = endPoint(pb, kb);
  let walk = end === 0 ? -1 : 1, sign = 1;
  for (let step = 0; step < 64; step++) {
    const vertical = pa[ka].x === pa[ka + 1].x;
    const along = (p: XY) => vertical ? p.y : p.x, across = (p: XY) => vertical ? p.x : p.y;
    const farA = ia === ka ? ia - 1 : ia + 1, farB = ib === kb ? ib - 1 : ib + 1;
    const ta = farA < 0 || farA >= pa.length ? 0 : Math.sign(across(pa[farA]) - across(pa[ia]));
    const tb = farB < 0 || farB >= pb.length ? 0 : Math.sign(across(pb[farB]) - across(pb[ib]));
    const ca = along(pa[ia]), cb = along(pb[ib]);
    // Turning to opposite sides: the one turning towards low goes low.
    if (ta !== tb) return sign * (ta < tb ? -1 : 1);
    if (ta === 0) return 0;
    if (ca !== cb) {
      // Same turn at different places: whoever leaves first takes the outside of the turn.
      const aFirst = walk > 0 ? ca < cb : ca > cb;
      return sign * (aFirst ? 1 : -1) * ta;
    }
    // Shared corner and turn: continue on the perpendicular line, where the
    // order is kept or mirrored depending on the corner.
    sign *= (walk < 0 ? 1 : -1) * ta;
    ka = farA < ia ? farA : ia; kb = farB < ib ? farB : ib;
    ia = farA; ib = farB; walk = ta;
  }
  return 0;
};

/** Cost of placing run `a` on the low side of run `b`. */
const pairCost = (a: Run, b: Run, topologies: Topology[]) => {
  const low = walkOrder(a, b, 0, topologies), high = walkOrder(a, b, 1, topologies);
  // The ends disagree and one order would lay the runs on top of each other:
  // weigh both ends, since an overlap costs far more than a crossing.
  if (low && high && low !== high) {
    const below = crossingsIfBelow(a, b);
    if (Math.max(below, crossingsIfBelow(b, a)) >= OVERLAP_COST) return below;
  }
  const order = low || high;
  return order ? (order > 0 ? 2 : 0) : crossingsIfBelow(a, b);
};

/**
 * Insert tracks one by one at the position that adds the fewest crossings.
 * Each insertion scores every slot with prefix sums, so a channel of n tracks
 * costs O(n²) pair comparisons (a plain sort would need a transitive order,
 * which crossing costs are not).
 */
const orderTracks = (tracks: Track[], topologies: Topology[]) => {
  const seeded = [...tracks].sort((a, b) => a.line - b.line || a.lo - b.lo || a.hi - b.hi
    || a.lead.net.localeCompare(b.lead.net) || a.lead.route - b.lead.route || a.lead.index - b.lead.index);
  const ordered: Track[] = [];
  for (const track of seeded) {
    const n = ordered.length;
    // below[i]: cost of ordered[i] sitting below the new track; above[i]: above it.
    const below = new Float64Array(n + 1), above = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      const other = ordered[i];
      // Fixed stubs keep their relative order.
      const fixedPair = track.fixed && other.fixed;
      below[i + 1] = below[i] + pairCost(other.lead, track.lead, topologies) + (fixedPair && other.line > track.line ? 100 : 0);
      above[i + 1] = above[i] + pairCost(track.lead, other.lead, topologies) + (fixedPair && other.line < track.line ? 100 : 0);
    }
    let bestSlot = n, bestCost = Infinity;
    for (let slot = 0; slot <= n; slot++) {
      let cost = below[slot] + above[n] - above[slot];
      // Categories prefer to stay together.
      if ((slot > 0 && ordered[slot - 1].lead.category !== track.lead.category) || (slot < n && ordered[slot].lead.category !== track.lead.category)) cost += 0.25;
      if (cost < bestCost) { bestCost = cost; bestSlot = slot; }
    }
    ordered.splice(bestSlot, 0, track);
  }
  return ordered;
};

/** Runs that overlap along their length and lie closer than `distance` across it, without straddling an obstacle. */
const clusterRuns = (runs: Run[], distance: number, vertical: boolean, scene: Scene) => {
  const parent = runs.map((_, i) => i);
  const find = (i: number): number => parent[i] === i ? i : (parent[i] = find(parent[i]));
  const blockedBetween = (a: Run, b: Run) => {
    const low = Math.min(a.line, b.line), high = Math.max(a.line, b.line);
    const lo = Math.max(a.lo, b.lo), hi = Math.min(a.hi, b.hi);
    if (low >= high || lo >= hi) return false;
    const query = vertical ? { a: { x: low, y: lo }, b: { x: high, y: hi } } : { a: { x: lo, y: low }, b: { x: hi, y: high } };
    for (const rect of scene.obstacleIndex.nearby(query)) {
      const [start, end, near, far] = vertical ? [rect.y, rect.y + rect.h, rect.x, rect.x + rect.w] : [rect.x, rect.x + rect.w, rect.y, rect.y + rect.h];
      if (end > lo && start < hi && far > low && near < high) return true;
    }
    return false;
  };
  const sorted = runs.map((run, i) => i).sort((a, b) => runs[a].line - runs[b].line);
  for (let i = 0; i < sorted.length; i++) {
    const a = runs[sorted[i]];
    for (let j = i + 1; j < sorted.length && runs[sorted[j]].line - a.line < distance; j++) {
      const b = runs[sorted[j]];
      if (!(a.lo <= b.hi && b.lo <= a.hi && !(a.route === b.route && Math.abs(a.index - b.index) === 1))) continue;
      if (blockedBetween(a, b)) continue;
      parent[find(sorted[i])] = find(sorted[j]);
    }
  }
  const groups = new Map<number, Run[]>();
  runs.forEach((run, i) => { const root = find(i); (groups.get(root) ?? groups.set(root, []).get(root)!).push(run); });
  return [...groups.values()];
};

const nudge = (topologies: Topology[], scene: Scene, options: RouterOptions) => {
  const runs = topologies.flatMap((topology, i) => topology.blocked ? [] : runsOf(i, topology));
  const offsets = new Map<Run, number>();
  for (const vertical of [true, false]) {
    const groups = clusterRuns(runs.filter(run => run.vertical === vertical), options.categorySpacing, vertical, scene);
    for (const group of groups) {
      if (group.length < 2) continue;
      // Runs of the same net (fan-out from one connector) share one track.
      const tracks: Track[] = [];
      for (const run of [...group].sort((a, b) => a.line - b.line || a.lo - b.lo || a.route - b.route || a.index - b.index)) {
        const track = tracks.find(item => !item.fixed && !run.fixed && item.lead.net === run.net && item.lo < run.hi && run.lo < item.hi);
        if (track) { track.runs.push(run); track.lo = Math.min(track.lo, run.lo); track.hi = Math.max(track.hi, run.hi); }
        else tracks.push({ runs: [run], lead: run, fixed: run.fixed, lo: run.lo, hi: run.hi, line: run.line });
      }
      if (tracks.length < 2) continue;
      const lines = group.map(run => run.line), lowLine = Math.min(...lines), highLine = Math.max(...lines);
      const lo = Math.min(...group.map(run => run.lo)), hi = Math.max(...group.map(run => run.hi));
      // Free space across the lines, bounded by components overlapping this span
      // and by connector stubs that must not fold back.
      let min = Math.max(...group.map(run => run.min)) - options.laneSpacing, max = Math.min(...group.map(run => run.max)) + options.laneSpacing;
      for (const rect of scene.obstacleRects) {
        const [start, end, near, far] = vertical ? [rect.y, rect.y + rect.h, rect.x, rect.x + rect.w] : [rect.x, rect.x + rect.w, rect.y, rect.y + rect.h];
        if (end <= lo || start >= hi) continue;
        if (far <= lowLine) min = Math.max(min, far);
        else if (near >= highLine) max = Math.min(max, near);
      }
      const place = (ordered: Track[]) => {
        // Interval packing in the chosen order: a track sits just above every
        // earlier track it overlaps along the channel, so tracks that never
        // meet share a lane and the bank stays as narrow as the order allows.
        const pack = (scale: number) => {
          const packed: number[] = [];
          for (let i = 0; i < ordered.length; i++) {
            let position = 0;
            for (let j = 0; j < i; j++) {
              const a = ordered[j], b = ordered[i];
              if (a.lo > b.hi || b.lo > a.hi) continue;
              const rawGap = a.lead.category !== b.lead.category ? options.categorySpacing : options.laneSpacing;
              const gap = scale < 1 ? Math.max(2, Math.floor((rawGap * scale) / 2) * 2) : rawGap;
              position = Math.max(position, packed[j] + gap);
            }
            packed.push(position);
          }
          return packed;
        };
        let positions = pack(1);
        let width = Math.max(...positions);
        let scale = 1;
        const room = max - min - 2 * options.laneSpacing;
        if (Number.isFinite(room) && width > room) {
          scale = Math.max(0.25, room / Math.max(1, width));
          positions = pack(scale);
          width = Math.max(...positions);
        }
        const fixedIndex = ordered.findIndex(track => track.fixed);
        let base = fixedIndex >= 0 ? ordered[fixedIndex].line - positions[fixedIndex] : (lowLine + highLine) / 2 - width / 2;
        if (fixedIndex < 0) {
          const low = min + options.laneSpacing, high = max - options.laneSpacing - width;
          if (low <= high) base = Math.min(Math.max(base, low), high);
        }
        const baseInt = scale < 1 ? Math.round(base / 2) * 2 : Math.round(base);
        const fits = baseInt >= min && baseInt + width <= max;
        return { positions, base: baseInt, fits };
      };
      let ordered = orderTracks(tracks, topologies), placed = place(ordered);
      // Fixed tracks pin the bank; when that pushes free tracks into a
      // component, move the free tracks to whichever side of the fixed ones has room.
      if (!placed.fits && ordered.some(track => track.fixed)) {
        const fixed = ordered.filter(track => track.fixed), free = ordered.filter(track => !track.fixed);
        for (const candidate of [[...free, ...fixed], [...fixed, ...free]]) {
          const attempt = place(candidate);
          if (attempt.fits) { ordered = candidate; placed = attempt; break; }
        }
      }
      const { positions, base } = placed;
      ordered.forEach((track, i) => {
        const value = base + positions[i];
        if (!track.fixed) for (const run of track.runs) offsets.set(run, value);
      });
    }
  }
  const lineByRoute = new Map<number, Map<number, number>>();
  for (const [run, value] of offsets) if (value !== run.line) (lineByRoute.get(run.route) ?? lineByRoute.set(run.route, new Map()).get(run.route)!).set(run.index, value);
  return topologies.map((topology, routeIndex) => {
    const moved = lineByRoute.get(routeIndex);
    const original = topology.points;
    if (!moved) return original;
    const changes = new Map(moved);
    const sourceNode = topology.edge.sourceNodeId, targetNode = topology.edge.targetNodeId;
    const sign = (p: XY, q: XY) => Math.sign(q.x - p.x) * 2 + Math.sign(q.y - p.y);
    const hits = (a: XY, b: XY, first: boolean, last: boolean) => !samePoint(a, b) && scene.obstacleIndex.nearby({ a, b }).some(rect => {
      const owner = scene.obstacleNodeByRect.get(rect);
      if (owner === sourceNode && first || owner === targetNode && last) return false;
      return segmentHitsRect(a, b, rect);
    });
    // Moving a segment can fold a run back or push it into a component: undo
    // just the offending moves (the original geometry is known to be safe).
    for (let attempt = 0; attempt < 4; attempt++) {
      // Rebuild corners from each segment's (possibly moved) line; collinear
      // neighbours on different lines are joined with a short jog.
      const lineOf = (i: number) => changes.get(i) ?? (original[i].x === original[i + 1].x ? original[i].x : original[i].y);
      const verticalAt = (i: number) => original[i].x === original[i + 1].x;
      const starts: XY[] = [original[0]], ends: XY[] = [];
      for (let i = 0; i < original.length - 2; i++) {
        const corner = original[i + 1], v = verticalAt(i), line = lineOf(i), next = lineOf(i + 1);
        if (v !== verticalAt(i + 1)) {
          const point = v ? { x: line, y: next } : { x: next, y: line };
          ends.push(point); starts.push(point);
        } else {
          ends.push(v ? { x: line, y: corner.y } : { x: corner.x, y: line });
          starts.push(v ? { x: next, y: corner.y } : { x: corner.x, y: next });
        }
      }
      ends.push(original.at(-1)!);
      const last = starts.length - 1, bad = new Set<number>();
      starts.forEach((start, i) => {
        if (sign(start, ends[i]) !== sign(original[i], original[i + 1]) || hits(start, ends[i], i === 0, i === last)) bad.add(i);
        if (i < last && hits(ends[i], starts[i + 1], false, false)) { bad.add(i); bad.add(i + 1); }
      });
      if (!bad.size) {
        const points: XY[] = [];
        for (let i = 0; i < starts.length; i++) {
          if (!points.length || !samePoint(points.at(-1)!, starts[i])) points.push(starts[i]);
          points.push(ends[i]);
        }
        return points;
      }
      // A bad segment may be caused by its neighbours' moves too.
      let removed = false;
      for (const i of bad) for (const k of [i - 1, i, i + 1]) removed = changes.delete(k) || removed;
      if (!removed) break;
    }
    return original;
  });
};

const toPath = (points: XY[]) => points.map((p, i) => i ? (p.x === points[i - 1].x ? `V${p.y}` : `H${p.x}`) : `M${p.x},${p.y}`).join(' ');

const reportCrossings = (routes: RoutedEdge[]) => {
  type Seg = { id: string; index: number; a: XY; b: XY };
  const verticals: Seg[] = [], horizontals: Seg[] = [];
  for (const route of routes) for (let i = 0; i < route.points.length - 1; i++) {
    const a = route.points[i], b = route.points[i + 1];
    if (samePoint(a, b)) continue;
    (a.x === b.x ? verticals : horizontals).push({ id: route.id, index: i, a, b });
  }
  const BUCKET = 256, buckets = new Map<number, Seg[]>();
  for (const h of horizontals) {
    const key = Math.floor(h.a.y / BUCKET);
    (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(h);
  }
  const byId = new Map(routes.map(route => [route.id, route]));
  for (const v of verticals) {
    const y0 = Math.min(v.a.y, v.b.y), y1 = Math.max(v.a.y, v.b.y);
    for (let key = Math.floor(y0 / BUCKET); key <= Math.floor(y1 / BUCKET); key++) for (const h of buckets.get(key) ?? []) {
      if (h.id === v.id) continue;
      const y = h.a.y, x = v.a.x;
      if (!(y > y0 && y < y1 && x > Math.min(h.a.x, h.b.x) && x < Math.max(h.a.x, h.b.x))) continue;
      const point = { x, y };
      byId.get(v.id)!.crossings.push({ point, withEdgeId: h.id, segmentIndex: v.index });
      byId.get(h.id)!.crossings.push({ point, withEdgeId: v.id, segmentIndex: h.index });
    }
  }
  for (const route of routes) route.crossings.sort((a: CableCrossing, b: CableCrossing) => a.segmentIndex - b.segmentIndex || a.point.x - b.point.x || a.point.y - b.point.y || a.withEdgeId.localeCompare(b.withEdgeId));
};

/** Crossings between already-routed cables (for example published routes), keyed by cable id. */
export const findCrossings = (routes: { id: string; points: XY[] }[]): Map<string, CableCrossing[]> => {
  const routed: RoutedEdge[] = routes.map(route => ({ id: route.id, status: 'routed', points: route.points, path: '', crossings: [] }));
  reportCrossings(routed);
  return new Map(routed.map(route => [route.id, route.crossings]));
};

export const routeCables = (edges: EdgeRouteInput[], routingScene: RoutingScene, options: RouterOptions): RoutedEdge[] => {
  if (!edges.length) return [];
  const scene = linesFor(routingScene, 8);
  const ordered = [...edges].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  // Cables between the same pair of device faces form a bundle that follows
  // the corridor of its middle cable (by connector order).
  const bundleKey = (edge: EdgeRouteInput) => edge.waypoints?.length ? undefined
    : `${edge.sourceNodeId}\u0000${edge.sourceSide ?? 'output'}\u0000${edge.targetNodeId}\u0000${edge.targetSide ?? 'input'}`;
  const bundles = new Map<string, EdgeRouteInput[]>();
  for (const edge of ordered) {
    const key = bundleKey(edge);
    if (key) (bundles.get(key) ?? bundles.set(key, []).get(key)!).push(edge);
  }
  const leaders = new Map<string, EdgeRouteInput>();
  for (const [key, members] of bundles) if (members.length > 1) {
    const byPort = [...members].sort((a, b) => a.source.y - b.source.y || a.source.x - b.source.x || a.target.y - b.target.y || a.target.x - b.target.x || (a.id < b.id ? -1 : 1));
    leaders.set(key, byPort[(byPort.length - 1) >> 1]);
  }
  const corridors = new Map<string, Set<string>>();
  const timed = (edge: EdgeRouteInput, congestion?: Congestion) => {
    const started = options.stats ? performance.now() : 0;
    const key = bundleKey(edge), leader = key ? leaders.get(key) : undefined;
    const topology = routeTopology(edge, scene, options, congestion, leader && leader !== edge ? corridors.get(key!) : undefined);
    if (leader === edge) {
      const lines = new Set<string>();
      topology.points.slice(1, -2).forEach((p, i) => { const q = topology.points[i + 2]; lines.add(p.x === q.x ? `v${p.x}` : `h${p.y}`); });
      corridors.set(key!, lines);
    }
    if (options.stats) options.stats.edgeMs[edge.id] = (options.stats.edgeMs[edge.id] ?? 0) + performance.now() - started;
    return topology;
  };
  // Leaders first so their corridors exist; results stay in id order.
  const leaderSet = new Set(leaders.values());
  const routed = new Map<EdgeRouteInput, Topology>();
  for (const edge of ordered) if (leaderSet.has(edge)) routed.set(edge, timed(edge));
  for (const edge of ordered) if (!leaderSet.has(edge)) routed.set(edge, timed(edge));
  const topologies = ordered.map(edge => routed.get(edge)!);
  // Negotiate congestion: reroute, in id order, cables crossing channels that
  // hold more cables than lanes, until nothing overflows or the budget ends.
  const congestion = new Congestion(scene, options.laneSpacing);
  for (const topology of topologies) if (!topology.blocked) congestion.update(topology.points, netOf(topology.edge), 1);
  const sameLines = (a: Set<string> | undefined, b: Set<string> | undefined) => {
    if (!a || !b || a.size !== b.size) return false;
    for (const line of a) if (!b.has(line)) return false;
    return true;
  };
  let negotiated = false;
  for (let iteration = 0; iteration < options.congestionIterations; iteration++) {
    const overflowed = congestion.overflowed();
    if (!overflowed.size) break;
    negotiated = true;
    const movedBundles = new Set<string>();
    const rerouteAt = (i: number) => {
      const topology = topologies[i];
      const key = bundleKey(topology.edge);
      const mustFollow = !!(key && movedBundles.has(key));
      if (topology.blocked || (!mustFollow && !congestion.touches(topology.points, overflowed))) return;
      const previousCorridor = key && leaderSet.has(topology.edge) ? corridors.get(key) : undefined;
      const net = netOf(topology.edge);
      congestion.update(topology.points, net, -1);
      const rerouted = timed(topology.edge, congestion);
      topologies[i] = rerouted.blocked ? topology : rerouted;
      congestion.update(topologies[i].points, net, 1);
      if (key && leaderSet.has(topology.edge) && !sameLines(previousCorridor, corridors.get(key))) movedBundles.add(key);
    };
    // Reroute bundle leaders before non-leaders so members see any updated corridor.
    for (let i = 0; i < topologies.length; i++) if (leaderSet.has(topologies[i].edge)) rerouteAt(i);
    for (let i = 0; i < topologies.length; i++) if (!leaderSet.has(topologies[i].edge)) rerouteAt(i);
  }
  // When no channel overflowed, run one crossing-reduction pass for cables
  // that cross perpendicular runs, accepting a reroute only when it strictly
  // reduces crossings without adding collinear sharing with other cables.
  if ((!negotiated || topologies.length <= 200) && options.congestionIterations > 0) {
    congestion.crossingWeight = CROSSING_COST;
    const movedBundles = new Set<string>();
    const reduceCrossingsAt = (i: number) => {
      const topology = topologies[i];
      const key = bundleKey(topology.edge);
      const mustFollow = !!(key && movedBundles.has(key));
      if (topology.blocked) return;
      const net = netOf(topology.edge);
      const before = congestion.routeCrossings(topology.points, net);
      if (!before && !mustFollow) return;
      const beforeShared = congestion.sharedLength(topology.points, net);
      const previousCorridor = key && leaderSet.has(topology.edge) ? corridors.get(key) : undefined;
      congestion.update(topology.points, net, -1);
      const rerouted = timed(topology.edge, congestion);
      const after = rerouted.blocked ? Infinity : congestion.routeCrossings(rerouted.points, net);
      const afterShared = rerouted.blocked ? Infinity : congestion.sharedLength(rerouted.points, net);
      if (!rerouted.blocked && afterShared <= beforeShared && (after < before || (mustFollow && after <= before))) {
        topologies[i] = rerouted;
        if (key && leaderSet.has(topology.edge) && !sameLines(previousCorridor, corridors.get(key))) movedBundles.add(key);
      } else if (key && leaderSet.has(topology.edge) && previousCorridor) {
        corridors.set(key, previousCorridor);
      }
      congestion.update(topologies[i].points, net, 1);
    };
    for (let i = 0; i < topologies.length; i++) if (leaderSet.has(topologies[i].edge)) reduceCrossingsAt(i);
    for (let i = 0; i < topologies.length; i++) if (!leaderSet.has(topologies[i].edge)) reduceCrossingsAt(i);
    congestion.crossingWeight = 0;
  }
  // Nudge twice: the first pass widens banks, which lengthens the runs that
  // lead into them; the second pass orders and spaces those longer runs.
  const first = nudge(topologies, scene, options);
  const nudged = nudge(topologies.map((topology, i) => topology.blocked ? topology : { ...topology, points: simplify(first[i], p => topology.pins.has(`${p.x},${p.y}`)) }), scene, options);
  const routes: RoutedEdge[] = topologies.map((topology, i) => {
    const points = topology.blocked ? topology.points : simplify(nudged[i], p => topology.pins.has(`${p.x},${p.y}`));
    return { id: topology.edge.id, status: 'routed', points, path: toPath(points), crossings: [], ...(topology.blocked ? { blocked: true } : {}) };
  });
  reportCrossings(routes);
  const byId = new Map(routes.map(route => [route.id, route]));
  return edges.map(edge => byId.get(edge.id)!);
};
