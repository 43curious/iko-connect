import { afterEach, describe, expect, it } from 'vitest';
import database from './db';
import { createProject, deleteProject, emptyCanvas, saveProject } from './projects';
import { disableProjectShare, enableProjectShare, getProjectShare, getSharedProject, normalizePublishedRoutes } from './projectShares';

const users: string[] = [];
const owner = () => {
  const id = crypto.randomUUID(); users.push(id);
  database.prepare('INSERT INTO users (id, email, display_name, password_hash, created_at, updated_at, email_verified_at) VALUES (?, ?, ?, ?, 1, 1, 1)').run(id, `${id}@example.test`, 'Owner', 'unused');
  return id;
};
const projectFor = (userId: string) => {
  const project = createProject(userId, 'Shared diagram');
  if ('error' in project) throw new Error(project.error);
  return project;
};
const tokenFrom = (share: { path: string | null } | null) => {
  if (!share) throw new Error('Missing share');
  return share.path!.split('/')[2];
};
afterEach(() => { for (const id of users.splice(0)) database.prepare('DELETE FROM users WHERE id = ?').run(id); });

describe('read-only project sharing', () => {
  it('keeps projects private by default and restricts sharing controls to their owner', () => {
    const user = owner(), other = owner(), project = projectFor(user);
    expect(getProjectShare(user, project.id)).toEqual({ path: null, publishedAt: null });
    expect(getSharedProject(project.id)).toBeNull();
    expect(enableProjectShare(other, project.id, false)).toBeNull();
    const token = tokenFrom(enableProjectShare(user, project.id, false));
    expect(getProjectShare(other, project.id)).toBeNull();
    expect(disableProjectShare(other, project.id)).toBe(false);
    expect(getSharedProject(token)).toEqual({ title: project.title, document: project.document, automaticRouting: false, routes: [], publishedAt: expect.any(Number) });
  });

  it('preserves the link across saves and routing updates and exposes only view data', () => {
    const user = owner(), project = projectFor(user);
    const share = enableProjectShare(user, project.id, false), token = tokenFrom(share);
    const document = { ...emptyCanvas(), spaces: [{ name: 'Studio', color: '#000000' }] };
    expect(saveProject(user, project.id, document, 1).status).toBe(200);
    expect(enableProjectShare(user, project.id, true)?.path).toBe(share?.path);
    expect(getSharedProject(token)).toEqual({ title: project.title, document, automaticRouting: true, routes: [], publishedAt: expect.any(Number) });
  });

  it('revokes old links permanently and cascades sharing on project deletion', () => {
    const user = owner(), project = projectFor(user);
    const oldToken = tokenFrom(enableProjectShare(user, project.id, false));
    expect(disableProjectShare(user, project.id)).toBe(true);
    expect(getSharedProject(oldToken)).toBeNull();
    const newToken = tokenFrom(enableProjectShare(user, project.id, false));
    expect(newToken).not.toBe(oldToken);
    expect(getSharedProject(oldToken)).toBeNull();
    deleteProject(user, project.id);
    expect(getSharedProject(newToken)).toBeNull();
    expect(database.prepare('SELECT token FROM project_shares WHERE project_id = ?').get(project.id)).toBeUndefined();
  });

  it('shows the published version until the owner publishes again', () => {
    const user = owner(), project = projectFor(user);
    const routes = [{ id: 'cable', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }];
    const token = tokenFrom(enableProjectShare(user, project.id, true, routes));
    const draft = { ...emptyCanvas(), spaces: [{ name: 'Half done', color: '#000000' }] };
    expect(saveProject(user, project.id, draft, 1).status).toBe(200);
    expect(getSharedProject(token)).toMatchObject({ document: project.document, routes });
    enableProjectShare(user, project.id, true);
    expect(getSharedProject(token)).toMatchObject({ document: draft, routes: [] });
  });

  it('keeps links made before publishing on the live saved document', () => {
    const user = owner(), project = projectFor(user);
    const token = tokenFrom(enableProjectShare(user, project.id, false));
    database.prepare('UPDATE project_shares SET snapshot = NULL, routes = NULL WHERE project_id = ?').run(project.id);
    const document = { ...emptyCanvas(), spaces: [{ name: 'Live', color: '#000000' }] };
    expect(saveProject(user, project.id, document, 1).status).toBe(200);
    expect(getSharedProject(token)).toMatchObject({ document, routes: [] });
  });

  it('rejects malformed published routes', () => {
    expect(normalizePublishedRoutes(undefined)).toEqual([]);
    expect(normalizePublishedRoutes([{ id: 'a', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], blocked: true, extra: 1 }])).toEqual([{ id: 'a', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], blocked: true }]);
    expect(normalizePublishedRoutes([{ id: 'a', points: [{ x: 0, y: 0 }] }])).toBeNull();
    expect(normalizePublishedRoutes([{ id: 'a', points: [{ x: 0, y: 0 }, { x: Infinity, y: 0 }] }])).toBeNull();
    expect(normalizePublishedRoutes([{ id: 'a', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }, { id: 'a', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }])).toBeNull();
    expect(normalizePublishedRoutes('routes')).toBeNull();
  });
});

describe('project size limits on the server', () => {
  it('rejects documents over the limits with the reason', () => {
    const user = owner(), project = projectFor(user);
    const big = { ...emptyCanvas(), nodes: Array.from({ length: 501 }, () => ({})) };
    expect(saveProject(user, project.id, big, 1)).toEqual({ status: 413, error: expect.stringMatching(/up to 500 devices; this would make 501/) });
    expect(createProject(user, 'Too big', big)).toEqual({ error: expect.stringMatching(/up to 500 devices/) });
  });
});
