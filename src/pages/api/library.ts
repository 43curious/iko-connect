import type { APIRoute } from 'astro';
import { verifyCsrf } from '../../server/auth';
import { getLibrary, saveLibraryDocument } from '../../server/library';
import { json, readJson, requestFailure } from '../../server/http';
export const GET: APIRoute = ({ locals }) => locals.session ? json({ ...getLibrary(locals.session.user.id), accountId: locals.session.user.id }) : json({ error: 'Authentication required.' }, 401);
export const PUT: APIRoute = async ({ locals, request }) => {
  if (!locals.session) return json({ error: 'Authentication required.' }, 401);
  if (!verifyCsrf(request, locals.session, request.headers.get('x-csrf-token'))) return json({ error: 'Request verification failed.' }, 403);
  try {
    const body = await readJson(request), result = saveLibraryDocument(locals.session.user.id, body.library, body.revision);
    return json(result, result.status);
  } catch (error) { return requestFailure(error); }
};
