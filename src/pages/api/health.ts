import type { APIRoute } from 'astro';
import database from '../../server/db';
import { count } from '../../server/monitoring';
import { json } from '../../server/http';
import { recoveryMailConfig } from '../../server/recoveryMail';
export const GET: APIRoute = () => {
  const started = performance.now();
  try {
    database.exec('PRAGMA busy_timeout = 100; BEGIN IMMEDIATE');
    // A rolled-back write checks both write-lock availability and storage usability.
    database.prepare('UPDATE schema_migrations SET applied_at = applied_at WHERE version = 1').run();
    database.exec('ROLLBACK');
    count('database_probes');
    if (performance.now() - started > 100) count('database_slow');
    return json({ status: 'ready', passwordRecovery: recoveryMailConfig() ? 'configured' : 'unavailable' });
  } catch {
    try { database.exec('ROLLBACK'); } catch { /* BEGIN may have failed. */ }
    count('database_unready'); return json({ status: 'unavailable' }, 503);
  } finally { database.exec('PRAGMA busy_timeout = 5000'); }
};
