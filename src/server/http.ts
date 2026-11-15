export class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** Bound bytes while streaming, including chunked requests without Content-Length. */
async function readBody(request: Request, limit: number) {
  if (Number(request.headers.get('content-length')) > limit) throw new RequestError(413, 'Request is too large.');
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError(400, 'Request body required.');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new RequestError(413, 'Request is too large.'); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, 'Invalid request body.');
  } finally { reader.releaseLock(); }
}
export async function readJson(request: Request, limit = 2 * 1024 * 1024 + 4096): Promise<Record<string, unknown>> {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') throw new RequestError(415, 'JSON required.');
  const text = await readBody(request, limit);
  try {
    const result: unknown = JSON.parse(text);
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
    return result as Record<string, unknown>;
  } catch { throw new RequestError(400, 'Invalid JSON.'); }
}
export async function readForm(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/x-www-form-urlencoded') throw new RequestError(415, 'Form data required.');
  return new URLSearchParams(await readBody(request, 16 * 1024));
}
export function requestFailure(error: unknown) {
  if (error instanceof RequestError) return json({ error: error.message }, error.status);
  // Storage exceptions must reach middleware monitoring, rather than being called invalid JSON.
  throw error;
}
