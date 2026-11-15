import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, chmodSync, constants } from 'node:fs';
import { resolve } from 'node:path';

export function restoreDatabase(source, target) {
  const database = new DatabaseSync(source, { readOnly: true });
  try {
    if (database.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('Backup integrity failed');
    for (const table of ['users', 'sessions', 'projects']) {
      if (!database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table)) throw new Error('Invalid application backup');
    }
  } finally { database.close(); }
  // Restore only to a new path; never overwrite an active database or its WAL.
  copyFileSync(source, target, constants.COPYFILE_EXCL);
  chmodSync(target, 0o600);
  // A restore must not revive revoked device sessions or previously consumed reset links.
  const restored = new DatabaseSync(target);
  try {
    restored.exec('BEGIN IMMEDIATE; DELETE FROM sessions;');
    if (restored.prepare("SELECT name FROM sqlite_schema WHERE name = 'password_resets'").get()) restored.exec('DELETE FROM password_resets');
    restored.exec('COMMIT');
  } finally { restored.close(); }
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.dirname, 'restore-database.mjs')) {
  if (process.argv.length !== 4) throw new Error('Usage: node scripts/restore-database.mjs BACKUP NEW_DATABASE_PATH');
  restoreDatabase(resolve(process.argv[2]), resolve(process.argv[3]));
  console.log(JSON.stringify({ event: 'restore_completed' }));
}
