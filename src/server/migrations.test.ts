import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrateDatabase, migrations } from './migrations';
import { backupDatabase } from '../../scripts/backup-database.mjs';
import { restoreDatabase } from '../../scripts/restore-database.mjs';
describe('database upgrades and recovery', () => {
  it('adopts a legacy schema without changing accounts, projects, port IDs or bends', () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(migrations[0].sql);
      db.exec("INSERT INTO users VALUES ('user','private@example.test','Name','hash',1,1)");
      const document = JSON.stringify({ nodes: [{id:'device',ports:[{id:'port'}]}], edges: [{id:'cable',waypoints:[{x:16,y:32}]}] });
      db.prepare("INSERT INTO projects VALUES ('project','user','Title',?,1,3,100,1,1)").run(document);
      migrateDatabase(db); migrateDatabase(db);
      expect(db.prepare('SELECT document, revision FROM projects').get()).toEqual({document,revision:3});
      // Accounts from before email verification count as verified.
      expect(db.prepare('SELECT email_verified_at FROM users').get()).toEqual({ email_verified_at: 1 });
      expect(db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get()?.count).toBe(migrations.length);
    } finally { db.close(); }
  });
  it('rolls back failed migrations and rejects a future schema', () => {
    const db = new DatabaseSync(':memory:');
    try {
      migrateDatabase(db);
      expect(() => migrateDatabase(db,[...migrations,{version:migrations.length + 1,sql:'CREATE TABLE unfinished (id TEXT); invalid syntax;'}])).toThrow();
      expect(db.prepare("SELECT name FROM sqlite_schema WHERE name='unfinished'").get()).toBeUndefined();
      db.exec('INSERT INTO schema_migrations VALUES (99, 1)'); expect(() => migrateDatabase(db)).toThrow('newer');
    } finally { db.close(); }
  });
  it('restores a live WAL snapshot on a fresh path and survives restart', () => {
    const directory = mkdtempSync(join(tmpdir(),'iko-backup-test-')), source = join(directory,'source.sqlite'), restored = join(directory,'restored.sqlite');
    let db = new DatabaseSync(source);
    try {
      migrateDatabase(db); db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
      db.exec("INSERT INTO users (id, email, display_name, password_hash, created_at, updated_at, email_verified_at) VALUES ('user','private@example.test','Name','hash',1,1,1)");
      const document=JSON.stringify({nodes:[{id:'node',ports:[{id:'port'}]}],edges:[{id:'cable',sourcePortId:'port',waypoints:[{x:32,y:64}]}]});
      db.prepare('INSERT INTO projects VALUES (?, ?, ?, ?, 1, 7, 2, 1, 1)').run('project','user','Title',document);
      db.prepare('INSERT INTO user_libraries VALUES (?, ?, 4, 1)').run('user','{"presets":[]}');
      db.prepare('INSERT INTO project_shares (project_id, token, automatic_routing) VALUES (?, ?, 0)').run('project', 'test-only-view-token');
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, 1)').run('old-session', 'user', 'old-csrf', Date.now()+60_000);
      db.prepare('INSERT INTO password_resets VALUES (?, ?, ?, 1)').run('old-reset-hash', 'user', Date.now()+60_000);
      const backup = backupDatabase(source,join(directory,'backups'),2);
      restoreDatabase(backup,restored); expect(() => restoreDatabase(backup,restored)).toThrow();
      db.close(); db = new DatabaseSync(restored); migrateDatabase(db);
      expect(db.prepare('SELECT revision FROM projects').get()?.revision).toBe(7);
      expect(db.prepare('SELECT document FROM projects').get()?.document).toBe(document);
      expect(db.prepare('SELECT revision FROM user_libraries').get()?.revision).toBe(4);
      expect(db.prepare('SELECT token FROM project_shares').get()?.token).toBe('test-only-view-token');
      expect(db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n).toBe(0);
      expect(db.prepare('SELECT COUNT(*) AS n FROM password_resets').get()?.n).toBe(0);
      expect(db.prepare('SELECT email FROM users').get()?.email).toBe('private@example.test');
    } finally { db.close(); rmSync(directory,{recursive:true,force:true}); }
  });
  it('reports real lock contention and disk-full failures without committing partial writes', () => {
    const directory = mkdtempSync(join(tmpdir(),'iko-fault-test-')), file = join(directory,'db.sqlite');
    const first = new DatabaseSync(file), second = new DatabaseSync(file);
    try {
      migrateDatabase(first); second.exec('PRAGMA busy_timeout=10'); first.exec('BEGIN IMMEDIATE');
      expect(() => second.exec('BEGIN IMMEDIATE')).toThrow(/locked/); first.exec('ROLLBACK');
      first.exec('CREATE TABLE fill (data BLOB); PRAGMA max_page_count=20');
      expect(() => first.prepare('INSERT INTO fill VALUES (?)').run(Buffer.alloc(1024*1024))).toThrow(/full/);
      expect(first.prepare('SELECT COUNT(*) AS count FROM fill').get()?.count).toBe(0);
      second.exec('BEGIN IMMEDIATE; ROLLBACK');
    } finally { first.close(); second.close(); rmSync(directory,{recursive:true,force:true}); }
  });
});
