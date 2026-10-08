import type { APIRoute } from 'astro';
import { verifyCsrf } from '../../server/auth';
import { readJson, json, requestFailure } from '../../server/http';
import { count, isClientEvent } from '../../server/monitoring';
export const POST: APIRoute = async ({ request, locals }) => {
  if (!locals.session) return json({ error: 'Authentication required.' }, 401);
  if (!verifyCsrf(request, locals.session, request.headers.get('x-csrf-token'))) return json({ error: 'Request verification failed.' }, 403);
  try {
    const body = await readJson(request, 256);
    if (!isClientEvent(body.event)) return json({ error: 'Invalid event.' }, 400);
    count(body.event); return json({ ok: true });
  } catch (error) { return requestFailure(error); }
};
