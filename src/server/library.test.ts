import { describe, it, expect } from 'vitest';
import database from './db';
import { getLibrary, saveLibraryDocument } from './library';
import { validateLibrary } from '../store/libraryDocument';
import { defaultCategoryCatalog } from '../components/library/libraryCatalog';
const user = () => {
  const id = crypto.randomUUID(); database.prepare('INSERT INTO users (id, email, display_name, password_hash, created_at, updated_at, email_verified_at) VALUES (?, ?, ?, ?, 1, 1, 1)').run(id,`${id}@example.test`,'Test','hash'); return id;
};
const library = () => ({presets:[{id:'preset',label:'My patch',category:'Custom',inputGroups:[],outputGroups:[],bidirectionalGroups:[{type:'SDI',amount:2,signalType:'sdi',position:'left'}]}],hidden:['builtin'],categories:defaultCategoryCatalog()});
describe('account library', () => {
  it('follows an account across reads and never leaks presets to another account', () => {
    const first=user(),second=user(),doc=library(); expect(saveLibraryDocument(first,doc,0).status).toBe(200);
    expect(getLibrary(first)).toEqual({library:doc,revision:1}); expect(getLibrary(second).library.presets).toEqual([]);
  });
  it('rejects stale revisions instead of silently replacing cloud presets', () => {
    const id=user(),doc=library(); expect(saveLibraryDocument(id,doc,0).status).toBe(200);
    expect(saveLibraryDocument(id,{...doc,hidden:[]},0).status).toBe(409);
    expect(saveLibraryDocument(id,{...doc,hidden:[]},1).status).toBe(200);
    expect(saveLibraryDocument(id,doc,1).status).toBe(409); expect(getLibrary(id).library.hidden).toEqual([]);
  });
  it('bounds groups, identifiers, signals and category input', () => {
    const doc=library(); expect(validateLibrary(doc)).toBeTruthy();
    expect(validateLibrary({...doc,presets:[...doc.presets,...doc.presets]})).toBeNull();
    expect(validateLibrary({...doc,presets:[{...doc.presets[0],inputGroups:[{type:'SDI',amount:300}]}]})).toBeNull();
    expect(validateLibrary({...doc,categories:{...doc.categories,assignments:[]}})).toBeNull();
  });
});
