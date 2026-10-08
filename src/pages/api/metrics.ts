import type { APIRoute } from 'astro';
import { timingSafeEqual } from 'node:crypto';
import { snapshot } from '../../server/monitoring';
import { json } from '../../server/http';
export const GET: APIRoute = ({ request }) => {
  const expected = process.env.IKO_MONITOR_TOKEN;
  if (!expected) return json({ error: 'Not found.' }, 404);
  const actual = request.headers.get('authorization') ?? '';
  const token = `Bearer ${expected}`;
  if (Buffer.byteLength(actual) !== Buffer.byteLength(token) || !timingSafeEqual(Buffer.from(actual), Buffer.from(token))) return json({ error: 'Unauthorized.' }, 401);
  return json(snapshot());
};
