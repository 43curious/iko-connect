import type { APIRoute } from 'astro';
import { verifyCsrf } from '../../../server/auth';
import { deleteProject, getProject, renameProject, saveProject } from '../../../server/projects';

import { json, readJson, requestFailure } from '../../../server/http';

export const GET: APIRoute = ({ params, locals }) => {
  if (!locals.session) return json({ error: 'Authentication required.' }, 401);
  const project = getProject(locals.session.user.id, params.id ?? '');
  return project ? json(project) : json({ error: 'Project not found.' }, 404);
};

export const PUT: APIRoute = async ({ params, request, locals }) => {
  const session = locals.session;
  if (!session) return json({ error: 'Authentication required.' }, 401);
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return json({ error: 'JSON required.' }, 415);
  if (!verifyCsrf(request, session, request.headers.get('x-csrf-token'))) return json({ error: 'Request verification failed.' }, 403);
  try {
    const body = await readJson(request) as { document?: unknown; revision?: unknown };
    const result = saveProject(session.user.id, params.id ?? '', body.document, body.revision);
    return json(result, result.status);
  } catch (error) { return requestFailure(error); }
};

export const PATCH: APIRoute = async ({ params, request, locals }) => {
  const session = locals.session;
  if (!session) return json({ error: 'Authentication required.' }, 401);
  if (!verifyCsrf(request, session, request.headers.get('x-csrf-token'))) return json({ error: 'Request verification failed.' }, 403);
  try {
    const body = await readJson(request) as { title?: unknown };
    return renameProject(session.user.id, params.id ?? '', body.title) ? json({ ok: true }) : json({ error: 'Project not found or title invalid.' }, 404);
  } catch (error) { return requestFailure(error); }
};

export const DELETE: APIRoute = ({ params, request, locals }) => {
  const session = locals.session;
  if (!session) return json({ error: 'Authentication required.' }, 401);
  if (!verifyCsrf(request, session, request.headers.get('x-csrf-token'))) return json({ error: 'Request verification failed.' }, 403);
  return deleteProject(session.user.id, params.id ?? '') ? json({ ok: true }) : json({ error: 'Project not found.' }, 404);
};
