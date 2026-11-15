import { isIP } from 'node:net';

/** Used for email links and origin checks; request Host headers never choose the public origin. */
export function publicOrigin() {
  try {
    const url = new URL(process.env.IKO_PUBLIC_URL ?? '');
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/' ? url.origin : null;
  } catch { return null; }
}

/** Opt in only behind a proxy that overwrites X-Real-IP and prevents direct backend access. */
export function authClientAddress(request: Request, fallback: string) {
  const forwarded = request.headers.get('x-real-ip')?.trim();
  return process.env.IKO_TRUST_PROXY === 'true' && forwarded && isIP(forwarded) ? forwarded : fallback;
}
