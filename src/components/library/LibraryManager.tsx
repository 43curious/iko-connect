import { initializeAccountLibrary, hasLegacyLibrary, importBrowserLibrary } from './accountLibrary';
import LibrarySyncStatus from './LibrarySyncStatus';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, X, Library, SlidersHorizontal } from 'lucide-react';
import { NODE_TYPES } from '../../nodes/NodeTypes';
import PortGroupEditor from '../ports/PortGroupEditor';
import { groupPlacement } from '../ports/portGroups';
import type { PortSide } from '../ports/portGroups';
import { allLibraryCategories, defaultCategoryCatalog, loadLibrary, movePresetGroup, normalizePreset, presetColumns, presetFromTemplate, saveLibrary, withPresetColumns } from './libraryCatalog';
import type { CategoryCatalog, LibraryEditorGroup, LibraryPortGroup, LibraryPreset } from './libraryCatalog';
import EmojiPicker from './EmojiPicker';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { NativeSelect } from '../ui/native-select';
import { Card } from '../ui/card';
import { Badge } from '../ui/badge';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../ui/tabs';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '../ui/dialog';

const blankGroup = (): LibraryPortGroup => ({ type: 'PORT', amount: 1, signalType: 'analog_audio' });

export default function LibraryManager() {
  const [loaded, setLoaded] = useState(false), [query, setQuery] = useState(''), [tab, setTab] = useState('library');
  const [categoryFilter, setCategoryFilter] = useState('all'), [sourceFilter, setSourceFilter] = useState('all');
  const [presets, setPresets] = useState<LibraryPreset[]>([]), [hidden, setHidden] = useState<string[]>([]);
  const [catalog, setCatalog] = useState<CategoryCatalog>(defaultCategoryCatalog);
  const [editing, setEditing] = useState<LibraryPreset | null>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const [newSection, setNewSection] = useState(''), [newCategory, setNewCategory] = useState('');

  useEffect(() => { let active = true; const load = () => { if (!active) return; const library = loadLibrary(); setPresets(library.presets); setHidden(library.hidden); setCatalog(library.categories); setLoaded(true); }; void initializeAccountLibrary().then(load); window.addEventListener('audiopatch-components-changed', load); return () => { active = false; window.removeEventListener('audiopatch-components-changed', load); }; }, []);
  useEffect(() => { if (loaded) saveLibrary(presets, hidden, catalog); }, [loaded, presets, hidden, catalog]);

  const categories = [...new Set([...allLibraryCategories(presets), ...Object.keys(catalog.assignments)])].filter(category => !catalog.deletedCategories.includes(category)).sort();
  const rank = new Map(catalog.categoryOrder.map((category, index) => [category, index]));
  const sections = catalog.sections.map(section => ({ section, categories: categories.filter(category => (catalog.assignments[category] ?? 'Other') === section).sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity) || a.localeCompare(b)) })).filter(item => item.categories.length);
  const matches = (label: string, category: string) => (categoryFilter === 'all' || categoryFilter === category) && `${label} ${category}`.toLowerCase().includes(query.toLowerCase());
  const visibleBuiltins = useMemo(() => NODE_TYPES.filter(node => sourceFilter !== 'presets' && !hidden.includes(node.id) && !presets.some(preset => preset.templateId === node.id) && matches(node.label, catalog.deletedCategories.includes(node.category) ? 'Other' : node.category)), [hidden, query, presets, categoryFilter, sourceFilter, catalog]);
  const visiblePresets = useMemo(() => presets.filter(preset => sourceFilter !== 'builtins' && matches(preset.label, preset.category)), [presets, query, categoryFilter, sourceFilter]);
  const countPorts = (groups: LibraryPortGroup[] = []) => groups.reduce((total, group) => total + group.amount, 0);
  const openEditor = (preset: LibraryPreset, trigger: HTMLButtonElement) => { returnFocus.current = trigger; setEditing(preset); };
  const savePreset = () => {
    if (!editing?.label.trim()) return;
    setPresets(items => [...items.filter(item => item.id !== editing.id && (!editing.templateId || item.templateId !== editing.templateId)), { ...editing, label: editing.label.trim() }]);
    setEditing(null);
  };
  const patchGroup = (side: PortSide, index: number, patch: Partial<LibraryEditorGroup>) => setEditing(current => { if (!current) return current; const groups = presetColumns(current); return withPresetColumns(current, { ...groups, [side]: groups[side].map((group, groupIndex) => groupIndex === index ? { ...group, ...patch } : group) }); });
  const addSection = () => { const name = newSection.trim(); if (name && !catalog.sections.includes(name)) setCatalog(current => ({ ...current, sections: [...current.sections, name] })); setNewSection(''); };
  const addCategory = () => { const name = newCategory.trim(); if (name && !categories.includes(name)) setCatalog(current => ({ ...current, assignments: { ...current.assignments, [name]: current.sections[0] ?? 'Other' }, categoryOrder: [...current.categoryOrder, name], deletedCategories: current.deletedCategories.filter(item => item !== name) })); setNewCategory(''); };
  const deleteCategory = (name: string) => {
    if (!confirm(`Delete ${name}? Saved presets will move to Other.`)) return;
    setPresets(items => items.map(item => item.category === name ? { ...item, category: 'Other' } : item));
    setCatalog(current => ({ ...current, assignments: { ...current.assignments, [name]: 'Other' }, deletedCategories: [...new Set([...current.deletedCategories, name])], categoryOrder: current.categoryOrder.filter(item => item !== name) }));
  };

  if (!loaded) return <div className="library-loading" role="status">Loading library…</div>;
  return <div className="library-manager">
    <section className="library-hero dashboard-intro"><div><p className="ui-eyebrow">Workspace / Library</p><h1>Component library</h1><p>Your equipment and reusable presets. Edit once, use in any project.</p></div><Button data-new-preset onClick={event => openEditor({ id: crypto.randomUUID(), label: 'New preset', category: 'Custom', inputGroups: [blankGroup()], outputGroups: [blankGroup()], bidirectionalGroups: [] }, event.currentTarget)}><Plus />New preset</Button></section>
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList aria-label="Library manager sections"><TabsTrigger value="library"><Library />Library</TabsTrigger><TabsTrigger value="organization"><SlidersHorizontal />Organization</TabsTrigger></TabsList>
      <TabsContent value="library">
        <div className="manager-toolbar">
          <label className="manager-search"><Search aria-hidden="true" /><Input aria-label="Search library" placeholder="Search components…" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <NativeSelect aria-label="Filter by category" value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)}><option value="all">All categories</option>{categories.map(category => <option key={category}>{category}</option>)}</NativeSelect>
          <NativeSelect aria-label="Filter by source" value={sourceFilter} onChange={event => setSourceFilter(event.target.value)}><option value="all">All components</option><option value="builtins">Built-in components</option><option value="presets">Saved presets</option></NativeSelect>
          {hidden.length > 0 && <Button variant="outline" size="sm" onClick={() => setHidden([])}>Restore {hidden.length} hidden</Button>}
        </div>
        <section className="manager-list" aria-labelledby="components-heading"><header><div><h2 id="components-heading">Components</h2><p>Select a component to edit its details and ports.</p></div><Badge variant="secondary">{visibleBuiltins.length + visiblePresets.length} components</Badge></header>
          {!visibleBuiltins.length && !visiblePresets.length && <div className="library-empty" role="status"><Search /><h3>No components found</h3><p>Try another search or change the filters.</p><Button variant="outline" onClick={() => { setQuery(''); setCategoryFilter('all'); setSourceFilter('all'); }}>Clear filters</Button></div>}
          {sections.map(({ section, categories: sectionCategories }) => <section className="manager-section" key={section}><h3>{section}</h3>{sectionCategories.map(category => {
            const saved = visiblePresets.filter(preset => preset.category === category), builtins = visibleBuiltins.filter(node => (catalog.deletedCategories.includes(node.category) ? 'Other' : node.category) === category);
            if (!saved.length && !builtins.length) return null;
            return <Card className="manager-category" key={category}><header><h4>{category}</h4><Badge variant="outline">{saved.length + builtins.length}</Badge></header><div className="component-grid">{saved.map(preset => <article key={preset.id} className="manager-item saved"><Button variant="ghost" className="component-edit" aria-label={`Edit ${preset.label}`} onClick={event => openEditor(structuredClone(preset), event.currentTarget)}><i aria-hidden="true">{preset.emoji || '◆'}</i><span><b>{preset.label}</b><small>{countPorts(preset.inputGroups)} in · {countPorts(preset.outputGroups)} out{countPorts(preset.bidirectionalGroups) ? ` · ${countPorts(preset.bidirectionalGroups)} I/O` : ''}</small><small>{preset.templateId ? 'edited built-in' : 'saved preset'}</small></span></Button><Button variant="ghost" size="sm" className={preset.templateId ? undefined : 'item-delete'} onClick={() => confirm(preset.templateId ? `Reset ${preset.label} to the original built-in component?` : `Delete ${preset.label}?`) && setPresets(items => items.filter(item => item.id !== preset.id))}>{preset.templateId ? 'Reset' : 'Delete'}</Button></article>)}{builtins.map(node => <article key={node.id} className="manager-item"><Button variant="ghost" className="component-edit" aria-label={`Edit ${node.label}`} onClick={event => openEditor({ ...presetFromTemplate(node), category: catalog.deletedCategories.includes(node.category) ? 'Other' : node.category }, event.currentTarget)}><i aria-hidden="true">{node.icon}</i><span><b>{node.label}</b><small>Built-in component</small></span></Button><Button variant="ghost" size="sm" onClick={() => setHidden(items => [...items, node.id])}>Hide</Button></article>)}</div></Card>;
          })}</section>)}
        </section>
      </TabsContent>
      <TabsContent value="organization">
        <Card className="category-sidebar organization-page"><header><h2>Organize your library</h2><p>Group categories into sections so equipment is easier to find.</p></header><div className="organization-adds"><div className="manager-add"><Input aria-label="New section" placeholder="New section" value={newSection} onChange={event => setNewSection(event.target.value)} /><Button variant="outline" onClick={addSection}>Add</Button></div><div className="manager-add"><Input aria-label="New category" placeholder="New category" value={newCategory} onChange={event => setNewCategory(event.target.value)} /><Button variant="outline" onClick={addCategory}>Add</Button></div></div><div className="category-map">{catalog.sections.map(section => <section key={section}><h3>{section}</h3>{categories.filter(category => (catalog.assignments[category] ?? 'Other') === section).map(category => <div key={category}><span>{category}</span><NativeSelect aria-label={`${category} section`} value={section} onChange={event => setCatalog(current => ({ ...current, assignments: { ...current.assignments, [category]: event.target.value } }))}>{catalog.sections.map(option => <option key={option}>{option}</option>)}</NativeSelect><Button variant="ghost" size="icon-sm" aria-label={`Delete ${category}`} disabled={category === 'Other'} onClick={() => deleteCategory(category)}><X /></Button></div>)}</section>)}</div></Card>
      </TabsContent>
    </Tabs>
    <LibrarySyncStatus />{loaded && hasLegacyLibrary() && <Button variant="outline" onClick={() => void importBrowserLibrary().catch(() => alert("Unable to import this browser library. Export your library and try again."))}>Import browser library</Button>}
    <Dialog open={editing !== null} onOpenChange={open => { if (!open) setEditing(null); }}>
      {editing && <DialogContent aria-modal="true" className="preset-editor" onCloseAutoFocus={event => { event.preventDefault(); if (returnFocus.current?.isConnected) returnFocus.current.focus(); else document.querySelector<HTMLButtonElement>('[data-new-preset]')?.focus(); }}>
        <DialogHeader><DialogTitle>{editing.label || 'New preset'}</DialogTitle><DialogDescription>{editing.templateId ? 'Edit this built-in component for future insertions. Existing diagrams stay unchanged.' : 'Define the component and the ports it needs.'}</DialogDescription></DialogHeader>
        <div className="preset-fields"><label>Component icon<EmojiPicker value={editing.emoji} onChange={emoji => setEditing({ ...editing, emoji: emoji || undefined })} /></label><label>Name<Input autoFocus maxLength={200} value={editing.label} onChange={event => setEditing({ ...editing, label: event.target.value })} /></label><label>Category<NativeSelect aria-label="Category" value={editing.category} onChange={event => setEditing(normalizePreset({ ...editing, category: event.target.value }))}>{categories.map(category => <option key={category}>{category}</option>)}</NativeSelect></label><label>Manual or specifications URL<Input type="url" placeholder="https://manufacturer.com/manual" value={editing.manualUrl ?? ''} onChange={event => setEditing({ ...editing, manualUrl: event.target.value })} /></label></div>
        <PortGroupEditor key={editing.id} layout={editing.layout} groups={presetColumns(editing)}
          onMove={move => {
            const result = movePresetGroup(editing, move);
            if (typeof result !== 'object') return result;
            setEditing(result.preset);
            return { index: result.index };
          }}
          onPatch={patchGroup}
          onAdd={side => setEditing(current => { if (!current) return current; const groups = presetColumns(current); return withPresetColumns(current, { ...groups, [side]: [...groups[side], { ...blankGroup(), ...groupPlacement(current.layout ? 'bidirectional' : side, side, current.layout), ...(current.layout === 'ethernet-switch' && side === 'output' ? { type: 'ETHERNET', signalType: 'ethernet' as const } : {}) }] }); })}
          onRemove={(side, index) => setEditing(current => { if (!current) return current; const groups = presetColumns(current); return withPresetColumns(current, { ...groups, [side]: groups[side].filter((_, groupIndex) => groupIndex !== index) }); })} />
        <DialogFooter><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button disabled={!editing.label.trim()} onClick={savePreset}>{editing.templateId ? 'Save changes' : 'Save preset'}</Button></DialogFooter>
      </DialogContent>}
    </Dialog>
  </div>;
}
