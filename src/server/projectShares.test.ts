import { afterEach, describe, expect, it } from 'vitest';
import database from './db';
import { createProject, deleteProject, emptyCanvas, saveProject } from './projects';
import { disableProjectShare, enableProjectShare, getProjectShare, getSharedProject } from './projectShares';

const users: string[] = [];
const owner = () => {
  const id = crypto.randomUUID(); users.push(id);
  database.prepare('INSERT INTO users VALUES (?, ?, ?, ?, 1, 1)').run(id, `${id}@example.test`, 'Owner', 'unused');
  return id;
};
const projectFor = (userId: string) => {
  const project = createProject(userId, 'Shared diagram');
  if ('error' in project) throw new Error(project.error);
  return project;
};
const tokenFrom = (share: { path: string } | null) => {
  if (!share) throw new Error('Missing share');
  return share.path.split('/')[2];
};
afterEach(() => { for (const id of users.splice(0)) database.prepare('DELETE FROM users WHERE id = ?').run(id); });

describe('read-only project sharing', () => {
  it('keeps projects private by default and restricts sharing controls to their owner', () => {
    const user = owner(), other = owner(), project = projectFor(user);
    expect(getProjectShare(user, project.id)).toEqual({ path: null });
    expect(getSharedProject(project.id)).toBeNull();
    expect(enableProjectShare(other, project.id, false)).toBeNull();
    const token = tokenFrom(enableProjectShare(user, project.id, false));
    expect(getProjectShare(other, project.id)).toBeNull();
    expect(disableProjectShare(other, project.id)).toBe(false);
    expect(getSharedProject(token)).toEqual({ title: project.title, document: project.document, automaticRouting: false });
  });

  it('preserves the link across saves and routing updates and exposes only view data', () => {
    const user = owner(), project = projectFor(user);
    const share = enableProjectShare(user, project.id, false), token = tokenFrom(share);
    const document = { ...emptyCanvas(), spaces: [{ name: 'Studio', color: '#000000' }] };
    expect(saveProject(user, project.id, document, 1).status).toBe(200);
    expect(enableProjectShare(user, project.id, true)).toEqual(share);
    expect(getSharedProject(token)).toEqual({ title: project.title, document, automaticRouting: true });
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
});
