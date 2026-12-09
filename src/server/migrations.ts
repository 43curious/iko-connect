import type { DatabaseSync } from 'node:sqlite';
export type Migration = { version: number; sql: string };
export const migrations: Migration[] = [
{ version: 1, sql: `


  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS sessions_expires_at ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS auth_attempts (
    address_hash TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;

  CREATE INDEX IF NOT EXISTS auth_attempts_expires_at ON auth_attempts(expires_at);

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    document TEXT NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 1,
    revision INTEGER NOT NULL DEFAULT 1,
    byte_size INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS projects_user_updated ON projects(user_id, updated_at DESC);
` },
{ version: 2, sql: `CREATE TABLE user_libraries (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 document TEXT NOT NULL, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;` },
{ version: 3, sql: `CREATE TABLE project_shares (
 project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
 token TEXT NOT NULL UNIQUE,
 automatic_routing INTEGER NOT NULL CHECK (automatic_routing IN (0, 1))
) STRICT;` },
{ version: 4, sql: `CREATE TABLE password_resets (
 token_hash TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX password_resets_user ON password_resets(user_id);
CREATE INDEX password_resets_expiry ON password_resets(expires_at);` },
{ version: 5, sql: `ALTER TABLE project_shares ADD COLUMN snapshot TEXT;
ALTER TABLE project_shares ADD COLUMN snapshot_schema_version INTEGER;
ALTER TABLE project_shares ADD COLUMN routes TEXT;
ALTER TABLE project_shares ADD COLUMN published_at INTEGER;` },
// Accounts that existed before verification count as verified.
{ version: 6, sql: `ALTER TABLE users ADD COLUMN email_verified_at INTEGER;
UPDATE users SET email_verified_at = created_at;
CREATE TABLE email_verifications (
 token_hash TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX email_verifications_user ON email_verifications(user_id);
CREATE INDEX email_verifications_expiry ON email_verifications(expires_at);` },
];

/** Adopt legacy databases and apply each upgrade atomically. Unknown future schemas fail closed. */
export function migrateDatabase(database: DatabaseSync, steps = migrations) {
 database.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL) STRICT');
 const applied = new Set((database.prepare('SELECT version FROM schema_migrations').all() as {version:number}[]).map(row => row.version));
 if ([...applied].some(version => !steps.some(step => step.version === version))) throw new Error('Database schema is newer than this application');
 for (const step of steps) {
  database.exec('BEGIN IMMEDIATE');
  try {
   // Another process may have migrated while we waited for the write lock.
   if (!database.prepare('SELECT version FROM schema_migrations WHERE version = ?').get(step.version)) {
    database.exec(step.sql);
    database.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(step.version, Date.now());
   }
   database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw error; }
 }
}
