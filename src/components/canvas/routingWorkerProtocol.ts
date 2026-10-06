import type { Node } from '../../types/graph';
import type { EdgeRouteInput, RoutedEdge, RoutingStats } from './geometry';

export type WorkerRouteOptions = {
  portMargin: number;
  laneSpacing: number;
  obstacleClearance: number;
  ripUpIterations?: number;
};

export type RoutingWorkerRequest = {
  requestId: number;
  edges: EdgeRouteInput[];
  nodes: Node[];
  options: WorkerRouteOptions;
};

export type RoutingWorkerTelemetry = {
  edgeCount: number;
  nodeCount: number;
  sceneCacheHit: boolean;
  sceneKeyMs: number;
  sceneBuildMs: number;
  routingMs: number;
  workerTotalMs: number;
  routeStats: RoutingStats;
};

export type RoutingWorkerResponse = {
  requestId: number;
  routes?: RoutedEdge[];
  error?: string;
  telemetry: RoutingWorkerTelemetry;
};
