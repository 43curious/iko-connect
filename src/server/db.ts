import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrateDatabase } from './migrations';
import { measureDatabase } from './monitoring';

const databasePath = process.env.VITEST ? ':memory:' : resolve(process.env.IKO_DATABASE_PATH ?? '.data/iko-connect.sqlite');
if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true });

const database = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
database.exec('PRAGMA busy_timeout = 5000');
migrateDatabase(database);
if (databasePath !== ':memory:') database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');

database.exec('DELETE FROM sessions WHERE expires_at <= unixepoch() * 1000; DELETE FROM auth_attempts WHERE expires_at <= unixepoch() * 1000;');

// Wrap execution only; retain native binding and never record SQL or bound values.
const observed = new Proxy(database, {
  get(target, key) {
    if (key === 'prepare') return (sql: string) => {
      const statement = target.prepare(sql);
      return new Proxy(statement, { get(item, method) {
        const value = Reflect.get(item, method, item);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => ['run', 'get', 'all'].includes(String(method))
          ? measureDatabase(() => value.apply(item, args)) : value.apply(item, args);
      } });
    };
    const value = Reflect.get(target, key, target);
    return typeof value === 'function' ? (...args: unknown[]) => measureDatabase(() => value.apply(target, args)) : value;
  },
});
export default observed;
