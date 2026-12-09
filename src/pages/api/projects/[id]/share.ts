import type { APIRoute } from 'astro';
import { verifyCsrf } from '../../../../server/auth';
import { disableProjectShare, enableProjectShare, getProjectShare, normalizePublishedRoutes } from '../../../../server/projectShares';
import { json, readJson, requestFailure } from '../../../../server/http';

export const GET: APIRoute = ({ locals, params }) => {
  if (!locals.session) return json({ error: 'Authentication required.' }, 401);
  const share = getProjectShare(locals.session.user.id, params.id ?? '');
  return share ? json(share) : json({ error: 'Project not found.' }, 404);
};

export const POST: APIRoute = async ({ locals, params, request }) => {
  const session = locals.session;
  if (!session) return json({ error: 'Authentication required.' }, 401);
  if (!verifyCsrf(request, session, request.headers.get('x-csrf-token'))) return json({ error: 'Request verification failed.' }, 403);
  try {
    // Routes for up to 2000 cables can exceed the document limit.
    const body = await readJson(request, 6 * 1024 * 1024);
    if (typeof body.automaticRouting !== 'boolean') return json({ error: 'Routing mode is required.' }, 400);
    const routes = normalizePublishedRoutes(body.routes);
    if (!routes) return json({ error: 'Cable routes are invalid.' }, 400);
    const share = enableProjectShare(session.user.id, params.id ?? '', body.automaticRouting, routes);
    return share ? json(share) : json({ error: 'Project not found.' }, 404);
  } catch (error) { return requestFailure(error); }
};

export const DELETE: APIRoute = ({ locals, params, request }) => {
  const session = locals.session;
  if (!session) return json({ error: 'Authentication required.' }, 401);
  if (!verifyCsrf(request, session, request.headers.get('x-csrf-token'))) return json({ error: 'Request verification failed.' }, 403);
  return disableProjectShare(session.user.id, params.id ?? '') ? json({ path: null }) : json({ error: 'Project not found.' }, 404);
};
