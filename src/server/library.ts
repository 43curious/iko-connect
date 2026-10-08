import database from './db';
import { defaultCategoryCatalog } from '../components/library/libraryCatalog';
import { validateLibrary } from '../store/libraryDocument';
export function getLibrary(userId: string) {
  const row = database.prepare('SELECT document, revision FROM user_libraries WHERE user_id = ?').get(userId) as {document:string;revision:number} | undefined;
  if (!row) return { library: { presets: [], hidden: [], categories: defaultCategoryCatalog() }, revision: 0 };
  const library = validateLibrary(JSON.parse(row.document));
  if (!library) throw new Error('Invalid stored library');
  return { library, revision: row.revision };
}
export function saveLibraryDocument(userId: string, input: unknown, revision: unknown) {
  const library = validateLibrary(input);
  if (!library || !Number.isSafeInteger(revision) || Number(revision) < 0) return { status: 400, error: 'Invalid library or revision.' };
  const document = JSON.stringify(library);
  if (Buffer.byteLength(document) > 2 * 1024 * 1024) return { status: 413, error: 'Library exceeds 2 MiB.' };
  const result = Number(revision) === 0
    ? database.prepare('INSERT INTO user_libraries VALUES (?, ?, 1, ?) ON CONFLICT(user_id) DO NOTHING').run(userId, document, Date.now())
    : database.prepare('UPDATE user_libraries SET document = ?, revision = revision + 1, updated_at = ? WHERE user_id = ? AND revision = ?').run(document, Date.now(), userId, Number(revision));
  return result.changes ? { status: 200, revision: Number(revision) + 1 } : { status: 409, error: 'Library changed in another browser.' };
}
