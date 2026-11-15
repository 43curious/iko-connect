import { randomBytes } from 'node:crypto';
import database from './db';
import { migrateDocument } from '../store/documentMigrations';

type ShareRow = { token: string };
const viewPath = (token: string) => `/view/${token}/`;

/** Only the owner can inspect, create, or revoke a link. Tokens grant viewing only. */
export function getProjectShare(userId: string, projectId: string) {
  const row = database.prepare(`SELECT project_shares.token FROM projects
    LEFT JOIN project_shares ON project_shares.project_id = projects.id
    WHERE projects.id = ? AND projects.user_id = ?`).get(projectId, userId) as { token: string | null } | undefined;
  return row ? { path: row.token ? viewPath(row.token) : null } : null;
}

export function enableProjectShare(userId: string, projectId: string, automaticRouting: boolean) {
  // One statement checks ownership and creates/updates the link atomically.
  const row = database.prepare(`INSERT INTO project_shares (project_id, token, automatic_routing)
    SELECT id, ?, ? FROM projects WHERE id = ? AND user_id = ?
    ON CONFLICT(project_id) DO UPDATE SET automatic_routing = excluded.automatic_routing
    RETURNING token`).get(randomBytes(32).toString('base64url'), Number(automaticRouting), projectId, userId) as ShareRow | undefined;
  return row ? { path: viewPath(row.token) } : null;
}

export function disableProjectShare(userId: string, projectId: string) {
  if (!getProjectShare(userId, projectId)) return false;
  database.prepare(`DELETE FROM project_shares WHERE project_id = ?
    AND project_id IN (SELECT id FROM projects WHERE user_id = ?)`).run(projectId, userId);
  return true;
}

/** Return only the title, canvas, and display mode; never account or editing credentials. */
export function getSharedProject(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const row = database.prepare(`SELECT projects.title, projects.document, projects.schema_version, project_shares.automatic_routing
    FROM project_shares JOIN projects ON projects.id = project_shares.project_id WHERE token = ?`)
    .get(token) as { title: string; document: string; schema_version: number; automatic_routing: number } | undefined;
  if (!row) return null;
  try {
    const document = migrateDocument(JSON.parse(row.document), row.schema_version);
    return document ? { title: row.title, document, automaticRouting: !!row.automatic_routing } : null;
  } catch { return null; }
}
