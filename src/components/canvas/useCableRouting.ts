import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCanvasStore } from '../../store/canvasStore';
import { reportClientEvent } from '../../store/clientEvents';
import type { Node, XY } from '../../types/graph';
import type { GraphIndex } from '../../graph/indexes';
import type { PublishedRoute } from '../../server/projectShares';
import { CABLE_LANE_SPACING, HALF_GRID, PORT_MARGIN, cableObstacleRect, orthogonalPathHitsRect, pointsToSvgPath, routeEdges, routeOrthogonalConnection } from './geometry';
import type { EdgeRouteInput, RoutedEdge } from './geometry';
import { ManualRouteCache } from './manualRouting';
import { findCrossings } from './router';
import { RoutingWorkerClient } from './routingWorkerClient';

export type DrawnRoute = { path: string; points: XY[]; blocked?: boolean; hops?: XY[] };

const LOCAL_ROUTE_LIMIT = 32;
const ROUTE_OPTIONS = { portMargin: PORT_MARGIN, laneSpacing: CABLE_LANE_SPACING, obstacleClearance: HALF_GRID };
const samePoint = (a: XY, b: XY) => a.x === b.x && a.y === b.y;
const sameWaypoints = (a?: XY[], b?: XY[]) => {
  const lenA = a?.length ?? 0, lenB = b?.length ?? 0;
  if (lenA !== lenB) return false;
  for (let i = 0; i < lenA; i++) if (!samePoint(a![i], b![i])) return false;
  return true;
};
const sameRouteInput = (a: EdgeRouteInput | undefined, b: EdgeRouteInput) => !!a
  && a.sourceNodeId === b.sourceNodeId && a.targetNodeId === b.targetNodeId
  && samePoint(a.source, b.source) && samePoint(a.target, b.target)
  && a.sourceSide === b.sourceSide && a.targetSide === b.targetSide && a.category === b.category
  && sameWaypoints(a.waypoints, b.waypoints);

/** Crossings drawn as hops on this cable's horizontal runs, ignoring cables that are being moved. */
const cableHops = (route: RoutedEdge, moving: ReadonlySet<string>) => {
  const hops = route.crossings.filter(crossing => !moving.has(crossing.withEdgeId)
    && route.points[crossing.segmentIndex]?.y === route.points[crossing.segmentIndex + 1]?.y).map(crossing => crossing.point);
  return hops.length ? hops : undefined;
};

/**
 * The route drawn for every cable. Automatic routing runs in a worker; until
 * its answer arrives (or while a device is dragged), affected cables are
 * routed here so they never cut through equipment and then jump. Manual
 * routing draws the bends as placed.
 */
export function useCableRouting({ routeInputs, nodes, graphIndex, geometryRevision, draggingNodeId, automaticRouting, publishedRouteList, csrfToken }: {
  routeInputs: EdgeRouteInput[]; nodes: Node[]; graphIndex: GraphIndex; geometryRevision: number; draggingNodeId: string | null;
  automaticRouting: boolean; publishedRouteList?: PublishedRoute[]; csrfToken?: string;
}) {
  const routeCache = useRef(new Map<string, RoutedEdge>());
  const routeInputCache = useRef(new Map<string, EdgeRouteInput>());
  const manualRouteCache = useRef(new ManualRouteCache());
  const routingClient = useRef<RoutingWorkerClient | null>(null);
  const [routeVersion, setRouteVersion] = useState(0);
  const [routing, setRouting] = useState(false);
  const telemetryToken = useRef(csrfToken); telemetryToken.current = csrfToken;

  useEffect(() => {
    const client = new RoutingWorkerClient({
      createWorker: () => new Worker(new URL('./routing.worker.ts', import.meta.url), { type: 'module' }),
      onRoutes: (response, job) => {
        routeCache.current = new Map(response.routes.map(route => [route.id, route]));
        routeInputCache.current = new Map(job.edges.map(input => [input.id, input]));
        setRouteVersion(version => version + 1);
      },
      onError: () => reportClientEvent('worker_failure', telemetryToken.current),
      onStateChange: setRouting,
      onTelemetry: telemetry => {
        if (typeof performance !== 'undefined') {
          performance.clearMeasures('iko-connect:cable-routing');
          performance.measure('iko-connect:cable-routing', {
            start: Math.max(0, performance.now() - telemetry.roundTripMs),
            duration: telemetry.roundTripMs,
            detail: telemetry,
          });
        }
        if (import.meta.env.DEV) console.debug('Cable routing telemetry', telemetry);
      },
    });
    routingClient.current = client;
    return () => { client.dispose(); routingClient.current = null; };
  }, []);

  // A published version carries the routes its owner saw. Each is used only
  // if it still starts and ends on its cable's ports; anything else is routed.
  const publishedRoutes = useMemo(() => {
    if (!publishedRouteList?.length) return new Map<string, DrawnRoute>();
    const inputs = new Map(routeInputs.map(input => [input.id, input]));
    const usable = publishedRouteList.filter(route => {
      const input = inputs.get(route.id);
      return input && samePoint(route.points[0], input.source) && samePoint(route.points.at(-1)!, input.target);
    });
    const crossings = findCrossings(usable);
    return new Map(usable.map((route): [string, DrawnRoute] => {
      const hops = cableHops({ id: route.id, status: 'routed', points: route.points, path: '', crossings: crossings.get(route.id) ?? [] }, new Set());
      return [route.id, { path: pointsToSvgPath(route.points), points: route.points, ...(route.blocked ? { blocked: true } : {}), ...(hops ? { hops } : {}) }];
    }));
  }, [publishedRouteList, routeInputs]);

  useEffect(() => {
    const client = routingClient.current;
    if (!client) return;
    if (!automaticRouting) {
      client.cancel(); routeCache.current.clear(); routeInputCache.current.clear();
      return;
    }
    if (draggingNodeId) { client.cancel(); return; }
    // A published version needs no routing unless a route no longer fits.
    if (publishedRoutes.size && routeInputs.every(input => publishedRoutes.has(input.id))) { client.cancel(); return; }
    if (!routeInputs.length) {
      client.cancel();
      routeCache.current.clear(); routeInputCache.current.clear(); setRouteVersion(version => version + 1);
      return;
    }
    client.schedule({ edges: routeInputs, nodes, options: ROUTE_OPTIONS });
    // routeInputs/nodes are intentionally invalidated by geometryRevision.
  }, [geometryRevision, draggingNodeId, automaticRouting]);

  const edgeRoutes = useMemo((): Map<string, DrawnRoute> => {
    if (!automaticRouting) return manualRouteCache.current.route(routeInputs);
    const draggedNode = draggingNodeId ? graphIndex.nodeById.get(draggingNodeId) : undefined;
    const cachedRoute = (input: EdgeRouteInput) => sameRouteInput(routeInputCache.current.get(input.id), input) ? routeCache.current.get(input.id) : undefined;
    // While dragging, reroute the device's own cables and any cable the
    // device now sits on.
    const draggedRect = draggedNode && cableObstacleRect(draggedNode);
    const moving = new Set(draggedNode ? routeInputs.filter(input => input.sourceNodeId === draggedNode.id || input.targetNodeId === draggedNode.id
      || orthogonalPathHitsRect(routeCache.current.get(input.id)?.points ?? [], draggedRect!)).map(input => input.id) : []);
    // Cables the worker has not routed yet (a dragged device's, or new ones)
    // are routed here, against every device, so they never cut through
    // equipment and then jump. Drag positions snap to the grid, so this runs
    // once per grid step; very large sets wait for the worker instead.
    const pending = routeInputs.filter(input => !publishedRoutes.has(input.id) && (moving.has(input.id) || !cachedRoute(input)?.path));
    let local = new Map<string, RoutedEdge>();
    if (pending.length && pending.length <= LOCAL_ROUTE_LIMIT) {
      try { local = new Map(routeEdges(pending, nodes, ROUTE_OPTIONS).map(route => [route.id, route])); }
      catch { /* Fall back to the simple routes below; the worker result follows. */ }
    }
    return new Map<string, DrawnRoute>(routeInputs.map((input): [string, DrawnRoute] => {
      const published = publishedRoutes.get(input.id);
      if (published) return [input.id, published];
      const cached = cachedRoute(input);
      // A cached route always has geometry; anything else falls back to a
      // flagged manual route below so a cable is never hidden.
      if (cached?.path && !moving.has(input.id)) return [input.id, { ...cached, hops: cableHops(cached, moving) }];
      const routed = local.get(input.id);
      if (routed?.path) return [input.id, routed.blocked ? { path: routed.path, points: routed.points, blocked: true } : { path: routed.path, points: routed.points }];
      const points = routeOrthogonalConnection(input.source, input.target, {
        sourceSide: input.sourceSide, targetSide: input.targetSide,
        portMargin: PORT_MARGIN, waypoints: input.waypoints,
      });
      return [input.id, { path: pointsToSvgPath(points), points, blocked: cached ? true : undefined }];
    }));
  }, [routeInputs, routeVersion, draggingNodeId, nodes, graphIndex, automaticRouting, publishedRoutes]);

  /** Drops worker results before the routing mode changes, so stale routes never show. */
  const resetRoutes = useCallback(() => {
    routingClient.current?.cancel();
    routeCache.current.clear(); routeInputCache.current.clear();
  }, []);

  return { edgeRoutes, routing, routeVersion, resetRoutes };
}
