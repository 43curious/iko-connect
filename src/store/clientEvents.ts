const last = new Map<string, number>();
export function reportClientEvent(event: 'worker_failure' | 'draft_failure', csrfToken?: string) {
  if (!csrfToken || Date.now() - (last.get(event) ?? 0) < 30_000) return;
  last.set(event, Date.now());
  void fetch('/api/client-events', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify({ event }), keepalive: true }).catch(() => {});
}
