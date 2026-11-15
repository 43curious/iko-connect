import { createRevisionSaver } from '../../store/revisionSaver';
import type { SaveNotice } from '../../store/revisionSaver';
import { validateLibrary } from '../../store/libraryDocument';
import type { LibraryDocument } from '../../store/libraryDocument';
import { loadLibrary, saveLibrary, libraryAccount, libraryKey, writeLibraryCache, registerLibraryPersistence, COMPONENTS_KEY, HIDDEN_KEY, CATEGORY_KEY } from './libraryCatalog';
import { reportClientEvent } from '../../store/clientEvents';

let ready: Promise<void> | undefined;
let saver: ReturnType<typeof createRevisionSaver<LibraryDocument>> | undefined;
let notice: SaveNotice = { state: 'saved', localUnavailable: false };
let savedText = '';
const listeners = new Set<() => void>();
export const subscribeLibrary = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const libraryNotice = () => notice;
const notify = (next: SaveNotice) => { notice = next; for (const listener of listeners) listener(); };
const csrf = () => document.querySelector<HTMLMetaElement>('meta[name="iko-csrf"]')?.content ?? '';
const draftKey = () => libraryKey('iko-library-draft');
const revisionKey = () => libraryKey('iko-library-revision');

export function initializeAccountLibrary(): Promise<void> {
  if (!libraryAccount()) return Promise.resolve();
  return ready ??= (async () => {
    let revision = 0, draft: {revision:number;document:LibraryDocument} | undefined;
    let initialState: SaveNotice['state'] = 'saved';
    try {
      revision = Number(localStorage.getItem(revisionKey()) ?? 0);
      const raw = JSON.parse(localStorage.getItem(draftKey()) ?? 'null');
      if (raw && Number.isSafeInteger(raw.revision) && raw.revision >= 0 && validateLibrary(raw.document)) draft = raw;
    } catch { /* Storage disabled; remote loading still works. */ }
    try {
      const response = await fetch('/api/library', { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) { initialState = response.status === 401 ? 'expired' : 'offline'; throw new Error(); }
      const data = await response.json();
      if (data.accountId !== libraryAccount()) { initialState = 'expired'; throw new Error(); }
      if (!validateLibrary(data.library) || !Number.isSafeInteger(data.revision) || data.revision < 0) throw new Error();
      if (draft) {
        if (draft.revision !== data.revision) initialState = 'conflict';
        revision = draft.revision; writeLibraryCache(draft.document);
      } else { revision = data.revision; writeLibraryCache(data.library); }
    } catch {
      if (initialState === 'saved') initialState = 'offline';
      if (draft) { revision = draft.revision; writeLibraryCache(draft.document); }
    }
    savedText = JSON.stringify(loadLibrary());
    saver = createRevisionSaver({
      revision, initialState, getDocument: () => loadLibrary(),
      writeDraft: (rev, document) => {
        try { localStorage.setItem(draftKey(), JSON.stringify({ revision: rev, document })); return writeLibraryCache(document); }
        catch { reportClientEvent('draft_failure', csrf()); return false; }
      },
      clearDraft: () => {
        savedText = JSON.stringify(loadLibrary());
        try { localStorage.removeItem(draftKey()); localStorage.setItem(revisionKey(), String(saver?.revision ?? revision)); } catch { /* Cloud copy is safe. */ }
      },
      save: async (library, rev) => {
        const response = await fetch('/api/library', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf() }, body: JSON.stringify({ library, revision: rev }), signal: AbortSignal.timeout(15_000) });
        const result = await response.json(); return { status: response.status, revision: result.revision };
      }, onNotice: notify,
    });
    notify({ state: initialState, localUnavailable: false });
    registerLibraryPersistence(() => { if (JSON.stringify(loadLibrary()) !== savedText) saver?.changed(); });
    if (draft) saver.changed();
    window.addEventListener('online', () => saver?.retry());
    document.addEventListener('visibilitychange', () => { if (document.hidden) { saver?.checkpoint(); void saver?.flush(); } });
    window.addEventListener('pagehide', () => saver?.checkpoint());
    window.addEventListener('iko-account-deleted', () => saver?.dispose());
  })();
}
export const retryLibrary = () => saver?.retry();
export async function reloadAccountLibrary() {
  if (!confirm('Discard unsaved library changes and load the account copy?')) return;
  try { localStorage.removeItem(draftKey()); } catch { return; }
  saver?.dispose();
  location.reload();
}
export function hasLegacyLibrary() {
  try {
    const owner = localStorage.getItem('iko-legacy-library-owner');
    return (!owner || owner === libraryAccount()) && [COMPONENTS_KEY, HIDDEN_KEY, CATEGORY_KEY].some(key => localStorage.getItem(key));
  } catch { return false; }
}
export async function importBrowserLibrary() {
  await initializeAccountLibrary();
  if (!hasLegacyLibrary()) return;
  const legacy = loadLibrary(true), current = loadLibrary();
  if (!validateLibrary(legacy)) throw new Error('Browser library is invalid.');
  const merged = { presets: [...current.presets.filter(item => !legacy.presets.some(preset => preset.id === item.id)), ...legacy.presets], hidden: [...new Set([...current.hidden, ...legacy.hidden])], categories: { sections: [...new Set([...current.categories.sections, ...legacy.categories.sections])], assignments: {...current.categories.assignments, ...legacy.categories.assignments}, categoryOrder: [...new Set([...current.categories.categoryOrder, ...legacy.categories.categoryOrder])], deletedCategories: [...new Set([...current.categories.deletedCategories, ...legacy.categories.deletedCategories])] } };
  if (!validateLibrary(merged)) throw new Error('Merged library is too large.');
  // Claim before importing so a different signed-in account cannot adopt private legacy data.
  localStorage.setItem('iko-legacy-library-owner', libraryAccount());
  saveLibrary(merged.presets, merged.hidden, merged.categories);
}
export function exportLibrary() {
  const blob = new Blob([JSON.stringify({ version: 1, library: loadLibrary() }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob), anchor = document.createElement('a');
  anchor.href = url; anchor.download = 'iko-component-library.json'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
