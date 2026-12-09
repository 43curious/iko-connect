import { randomBytes } from 'node:crypto';
import database from './db';
import { migrateDocument } from '../store/documentMigrations';
import type { XY } from '../types/graph';

/** A cable as the owner saw it when publishing; the viewer draws it without routing. */
export type PublishedRoute = { id: string; points: XY[]; blocked?: true };

type ShareRow = { token: string; published_at: number | null };
const viewPath = (token: string) => `/view/${token}/`;
const shareInfo = (row: ShareRow) => ({ path: viewPath(row.token), publishedAt: row.published_at });

const MAX_ROUTES = 2000, MAX_ROUTE_POINTS = 512;
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e7;

/** Shape-check client routes. Invalid input is rejected; the viewer still checks each route against its cable's ports. */
export function normalizePublishedRoutes(input: unknown): PublishedRoute[] | null {
  if (input == null) return [];
  if (!Array.isArray(input) || input.length > MAX_ROUTES) return null;
  const seen = new Set<string>(), routes: PublishedRoute[] = [];
  for (const item of input as { id?: unknown; points?: unknown; blocked?: unknown }[]) {
    if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 128 || seen.has(item.id)
      || !Array.isArray(item.points) || item.points.length < 2 || item.points.length > MAX_ROUTE_POINTS) return null;
    const points = (item.points as { x?: unknown; y?: unknown }[]).map(point => point && finite(point.x) && finite(point.y) ? { x: point.x as number, y: point.y as number } : null);
    if (points.some(point => !point)) return null;
    seen.add(item.id);
    routes.push({ id: item.id, points: points as XY[], ...(item.blocked === true ? { blocked: true as const } : {}) });
  }
  return routes;
}

/** Only the owner can inspect, create, or revoke a link. Tokens grant viewing only. */
export function getProjectShare(userId: string, projectId: string) {
  const row = database.prepare(`SELECT project_shares.token, project_shares.published_at FROM projects
    LEFT JOIN project_shares ON project_shares.project_id = projects.id
    WHERE projects.id = ? AND projects.user_id = ?`).get(projectId, userId) as { token: string | null; published_at: number | null } | undefined;
  return row ? row.token ? shareInfo(row as ShareRow) : { path: null, publishedAt: null } : null;
}

/**
 * Create the link, or publish again to an existing one (the token is kept).
 * Either way the last saved document and the owner's routes become the
 * version readers see; later edits stay private until the next publish.
 */
export function enableProjectShare(userId: string, projectId: string, automaticRouting: boolean, routes: PublishedRoute[] = []) {
  // One statement checks ownership and creates/updates the link atomically.
  const row = database.prepare(`INSERT INTO project_shares (project_id, token, automatic_routing, snapshot, snapshot_schema_version, routes, published_at)
    SELECT id, ?, ?, document, schema_version, ?, ? FROM projects WHERE id = ? AND user_id = ?
    ON CONFLICT(project_id) DO UPDATE SET automatic_routing = excluded.automatic_routing, snapshot = excluded.snapshot,
      snapshot_schema_version = excluded.snapshot_schema_version, routes = excluded.routes, published_at = excluded.published_at
    RETURNING token, published_at`).get(randomBytes(32).toString('base64url'), Number(automaticRouting), JSON.stringify(routes), Date.now(), projectId, userId) as ShareRow | undefined;
  return row ? shareInfo(row) : null;
}

export function disableProjectShare(userId: string, projectId: string) {
  if (!getProjectShare(userId, projectId)) return false;
  database.prepare(`DELETE FROM project_shares WHERE project_id = ?
    AND project_id IN (SELECT id FROM projects WHERE user_id = ?)`).run(projectId, userId);
  return true;
}

/** Return only the title, published canvas, routes and display mode; never account or editing credentials. */
export function getSharedProject(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const row = database.prepare(`SELECT projects.title, projects.document, projects.schema_version, project_shares.automatic_routing,
      project_shares.snapshot, project_shares.snapshot_schema_version, project_shares.routes, project_shares.published_at
    FROM project_shares JOIN projects ON projects.id = project_shares.project_id WHERE token = ?`)
    .get(token) as { title: string; document: string; schema_version: number; automatic_routing: number; snapshot: string | null; snapshot_schema_version: number | null; routes: string | null; published_at: number | null } | undefined;
  if (!row) return null;
  try {
    // Links created before publishing existed show the live saved document.
    const document = row.snapshot != null ? migrateDocument(JSON.parse(row.snapshot), row.snapshot_schema_version ?? 0) : migrateDocument(JSON.parse(row.document), row.schema_version);
    if (!document) return null;
    const routes = row.routes ? normalizePublishedRoutes(JSON.parse(row.routes)) ?? [] : [];
    return { title: row.title, document, automaticRouting: !!row.automatic_routing, routes, publishedAt: row.published_at };
  } catch { return null; }
}
