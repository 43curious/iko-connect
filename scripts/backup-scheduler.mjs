import { backupDatabase } from './backup-database.mjs';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const directory = process.env.IKO_BACKUP_DIR ?? '/backups';
const interval = Number(process.env.IKO_BACKUP_INTERVAL_HOURS ?? 24) * 3600_000;
if (!Number.isFinite(interval) || interval < 3600_000) throw new Error('Backup interval must be at least one hour');
let last = 0;
try { last = Number(readFileSync(join(directory,'.last-success'),'utf8')); } catch { /* First startup. */ }
function tick() {
  if (Date.now() - last < interval) return;
  try {
    backupDatabase(process.env.IKO_DATABASE_PATH ?? '/data/iko-connect.sqlite', directory, Number(process.env.IKO_BACKUP_RETENTION ?? 14));
    last = Date.now(); writeFileSync(join(directory,'.last-success'),String(last),{mode:0o600});
    console.log(JSON.stringify({event:'backup_completed',time:new Date(last).toISOString()}));
  } catch { console.error(JSON.stringify({event:'backup_failed'})); }
}
tick(); const timer=setInterval(tick,60_000);
process.on('SIGTERM',()=> { clearInterval(timer); process.exit(0); });
