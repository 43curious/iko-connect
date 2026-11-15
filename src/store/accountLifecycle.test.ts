import { expect, it } from 'vitest';
import { clearAccountStorage } from './accountLifecycle';

it('clears deleted account drafts/caches and claimed legacy data while retaining other accounts', () => {
  const values = new Map([['audiopatch-components:deleted', 'private'], ['iko-library-draft:deleted', 'draft'], ['iko-connect-draft:project', 'canvas'],
    ['audiopatch-components:other', 'keep'], ['iko-connect-draft:other-project', 'keep'], ['iko-legacy-library-owner', 'deleted'], ['audiopatch-components', 'legacy']]);
  const storage: Storage = { get length() { return values.size; }, clear: () => values.clear(), key: i => [...values.keys()][i] ?? null,
    getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); }, removeItem: key => { values.delete(key); } };
  clearAccountStorage({ accountId: 'deleted', projectIds: ['project'] }, storage);
  expect([...values.keys()]).toEqual(['audiopatch-components:other', 'iko-connect-draft:other-project']);
});
