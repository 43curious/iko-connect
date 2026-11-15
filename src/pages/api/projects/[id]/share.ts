import type { APIRoute } from 'astro';
import { verifyCsrf } from '../../../../server/auth';
import { disableProjectShare, enableProjectShare, getProjectShare } from '../../../../server/projectShares';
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
    const body = await readJson(request);
    if (typeof body.automaticRouting !== 'boolean') return json({ error: 'Routing mode is required.' }, 400);
    const share = enableProjectShare(session.user.id, params.id ?? '', body.automaticRouting);
    return share ? json(share) : json({ error: 'Project not found.' }, 404);
  } catch (error) { return requestFailure(error); }
};

export const DELETE: APIRoute = ({ locals, params, request }) => {
  const session = locals.session;
  if (!session) return json({ error: 'Authentication required.' }, 401);
  if (!verifyCsrf(request, session, request.headers.get('x-csrf-token'))) return json({ error: 'Request verification failed.' }, 403);
  return disableProjectShare(session.user.id, params.id ?? '') ? json({ path: null }) : json({ error: 'Project not found.' }, 404);
};
