import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync, readdirSync, renameSync, unlinkSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

export function backupDatabase(source, directory, retention = 14) {
  if (!Number.isInteger(retention) || retention < 2) throw new Error('Keep at least two backups');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  const name = `iko-${new Date().toISOString().replaceAll(':', '-')}-${crypto.randomUUID()}.sqlite`;
  const target = join(directory, name), temporary = `${target}.partial`;
  const database = new DatabaseSync(source, { readOnly: true });
  try {
    database.exec('PRAGMA busy_timeout = 5000');
    // SQLite's snapshot includes committed WAL data and leaves the live database usable.
    database.prepare('VACUUM INTO ?').run(temporary);
    chmodSync(temporary, 0o600);
    const snapshot = new DatabaseSync(temporary, { readOnly: true });
    try { if (snapshot.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('Backup integrity failed'); }
    finally { snapshot.close(); }
    renameSync(temporary, target);
    const backups = readdirSync(directory).filter(file => /^iko-\d{4}-\d{2}-\d{2}T.*-[0-9a-f-]{36}\.sqlite$/.test(file)).sort().reverse();
    for (const old of backups.slice(retention)) unlinkSync(join(directory, old));
    return target;
  } finally { database.close(); if (existsSync(temporary)) unlinkSync(temporary); }
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.dirname, 'backup-database.mjs')) {
  const source = resolve(process.env.IKO_DATABASE_PATH ?? '.data/iko-connect.sqlite');
  const target = backupDatabase(source, resolve(process.env.IKO_BACKUP_DIR ?? '.data/backups'), Number(process.env.IKO_BACKUP_RETENTION ?? 14));
  console.log(JSON.stringify({ event: 'backup_completed', file: target }));
}
