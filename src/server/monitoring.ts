const counters = new Map<string, number>();
const allowedEvents = ['worker_failure', 'draft_failure'] as const;
export type ClientEvent = typeof allowedEvents[number];
export const isClientEvent = (event: unknown): event is ClientEvent => typeof event === 'string' && allowedEvents.includes(event as ClientEvent);
export const count = (name: string) => counters.set(name, (counters.get(name) ?? 0) + 1);
const databaseMetrics = { calls: 0, totalMs: 0, maxMs: 0, slowCalls: 0, errors: 0 };
export const snapshot = () => ({ uptimeSeconds: Math.floor(process.uptime()), counters: Object.fromEntries(counters), database: { ...databaseMetrics } });
export function measureDatabase<T>(operation: () => T): T {
  const started = performance.now(); databaseMetrics.calls++;
  try { return operation(); } catch (error) { databaseMetrics.errors++; count(errorCode(error)); throw error; }
  finally { const elapsed = performance.now() - started; databaseMetrics.totalMs += elapsed; databaseMetrics.maxMs = Math.max(databaseMetrics.maxMs, elapsed); if (elapsed > 100) databaseMetrics.slowCalls++; }
}
export const requestRoute = (path: string) => {
  const normalized = path.replace(/\/$/, '') || '/';
  if (normalized === '/app/account' || normalized === '/forgot-password') return normalized;
  if (/^\/api\/projects\/[^/]+$/.test(normalized)) return '/api/projects/:id';
  if (/^\/api\/projects\/[^/]+\/share$/.test(normalized)) return '/api/projects/:id/share';
  if (normalized.startsWith('/view/')) return '/view/:token';
  if (normalized.startsWith('/reset-password/')) return '/reset-password/:token';
  if (/^\/app\/(?!library$)[^/]+$/.test(normalized)) return '/app/:id';
  if (normalized.startsWith('/_astro/')) return '/_astro/*';
  return ['/', '/app', '/app/library', '/login', '/register', '/api/projects', '/api/library', '/api/health', '/api/metrics', '/api/client-events'].includes(normalized) ? normalized : 'other';
};
export const errorCode = (error: unknown) => {
  const code = (error as { code?: unknown; errcode?: unknown })?.code;
  const sqlite = (error as { errcode?: unknown })?.errcode;
  if (sqlite === 5 || sqlite === 6) return 'SQLITE_BUSY';
  if (sqlite === 13) return 'SQLITE_FULL';
  if (sqlite === 8) return 'SQLITE_READONLY';
  if (sqlite === 10) return 'SQLITE_IOERR';
  if (sqlite === 11) return 'SQLITE_CORRUPT';
  if (sqlite === 14) return 'SQLITE_CANTOPEN';
  return typeof code === 'string' && /^SQLITE_[A-Z_]+$/.test(code) ? code : 'INTERNAL_ERROR';
};
export function recordRequest(method: string, path: string, status: number, durationMs: number, requestId: string, code?: string) {
  count('requests'); count(`http_${Math.floor(status / 100)}xx`);
  if (method === 'PUT' && path.startsWith('/api/')) {
    count(status === 409 ? 'save_conflicts' : status >= 400 ? 'save_failures' : 'saves');
  }
  if (code) count(code);
  // Never log query strings, bodies, auth headers, email, or error messages.
  if (!process.env.VITEST) console.log(JSON.stringify({ event: 'request', method, route: requestRoute(path).slice(0, 160), status, durationMs: Math.round(durationMs), requestId, ...(code ? { code } : {}) }));
}
