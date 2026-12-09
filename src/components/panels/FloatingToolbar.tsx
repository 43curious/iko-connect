import { initializeAccountLibrary } from '../library/accountLibrary';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { NODE_TYPES, SIGNAL_TYPES, templateSignal } from '../../nodes/NodeTypes';
import { useCanvasStore } from '../../store/canvasStore';
import NodeInspector from './NodeInspector';
import ProjectShare from './ProjectShare';
import type { PublishedRoute } from '../../server/projectShares';
import { canvasJson, openCanvasFile, protectedViewJson } from '../canvas/share';
import type { CanvasDocument } from '../canvas/share';
import { canvasDataFromState } from '../../store/canvasDocument';
import { createGraphIndex, resolveEdge } from '../../graph/indexes';
import { hasEthernetPort } from '../../types/graph';
import { allLibraryCategories, defaultCategoryCatalog, loadLibrary } from '../library/libraryCatalog';
import type { LibraryPortGroup, LibraryPreset } from '../library/libraryCatalog';
import { Button, buttonVariants } from '../ui/button';
import { Input } from '../ui/input';
import { NativeSelect } from '../ui/native-select';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../ui/tabs';
import { Separator } from '../ui/separator';
import { PanelRightClose, PanelRightOpen, ArrowUpRight, Plus, X, Search, FileDown } from 'lucide-react';

const labels = (groups: LibraryPortGroup[]) => groups.flatMap(group => { const groupId = crypto.randomUUID(); return Array.from({ length: Math.max(0, group.amount) }, (_, index) => ({ label: `${group.type || 'PORT'} ${index + 1}`, signalType: group.signalType ?? templateSignal(group.type), position: group.position, groupId })); });
const specsUrl = (label: string, value?: string) => {
  try { const url = new URL(value ?? ''); if (['http:', 'https:'].includes(url.protocol)) return url.href; } catch { /* Search below. */ }
  return `https://duckduckgo.com/?q=${encodeURIComponent(`${label} technical specifications manual PDF`)}`;
};

function FloatingToolbar({ exportSnapshot, svgRef, onOpenCanvas, onAutoAlign, projectId, csrfToken, automaticRouting, prepareShare }: { prepareShare?: () => Promise<PublishedRoute[] | string>; exportSnapshot: () => SVGSVGElement | undefined; svgRef: React.RefObject<SVGSVGElement | null>; onOpenCanvas: (document: CanvasDocument, merge?: boolean) => void; onAutoAlign: () => void; projectId?: string; csrfToken?: string; automaticRouting: boolean }) {
  const fileInput = useRef<HTMLInputElement>(null), fileMode = useRef<'open' | 'import'>('open');
  const [q, setQ] = useState(''), [exportPassword, setExportPassword] = useState(''), [notice, setNotice] = useState('');
  const [open, setOpen] = useState(() => !window.matchMedia('(pointer: coarse)').matches), [tab, setTab] = useState('library'), [projectTab, setProjectTab] = useState('general');
  const [saved, setSaved] = useState<LibraryPreset[]>([]), [hidden, setHidden] = useState<string[]>([]), [categoryCatalog, setCategoryCatalog] = useState(defaultCategoryCatalog);
  const [vlanTag, setVlanTag] = useState('10'), [vlanName, setVlanName] = useState(''), [vlanColor, setVlanColor] = useState('#22c55e');
  const selectedNodeId = useCanvasStore(state => state.selectedNodeId), selectedNodeIds = useCanvasStore(state => state.selectedNodeIds);
  const portCollections = useCanvasStore(useShallow(state => state.nodes.map(node => node.ports)));
  const selected = useCanvasStore(state => state.nodes.some(node => node.id === selectedNodeId));
  const s = useCanvasStore(useShallow(state => ({
    nodes: state.nodes, portLayer: state.portLayer, spaces: state.spaces, vlans: state.vlans, selectedVlanId: state.selectedVlanId,
    setPortLayer: state.setPortLayer, addSpace: state.addSpace, updateSpace: state.updateSpace, deleteSpace: state.deleteSpace,
    addVlan: state.addVlan, updateVlan: state.updateVlan, deleteVlan: state.deleteVlan, selectVlan: state.selectVlan,
    setNodeVlanAssignment: state.setNodeVlanAssignment, addNode: state.addNode, addCustomNode: state.addCustomNode,
  })));
  const aliasLayers = useMemo(() => Math.max(1, ...portCollections.flatMap(ports => ports.map(port => port.aliases?.length ?? 0))), [portCollections]);
  const categoryOptions = [...new Set([...allLibraryCategories(saved), ...Object.keys(categoryCatalog.assignments), ...s.nodes.map(node => node.category || 'Custom')])].filter(category => !categoryCatalog.deletedCategories.includes(category)).sort();
  const matches = (label: string, category: string) => `${category} ${label}`.toLowerCase().includes(q.toLowerCase());
  const groups = useMemo(() => NODE_TYPES.filter(node => !hidden.includes(node.id) && !saved.some(preset => preset.templateId === node.id) && matches(node.label, node.category)).reduce<Record<string, typeof NODE_TYPES>>((all, node) => { (all[categoryCatalog.deletedCategories.includes(node.category) ? 'Other' : node.category] ??= []).push(node); return all; }, {}), [q, hidden, saved, categoryCatalog]);
  const savedGroups = useMemo(() => saved.filter(preset => matches(preset.label, preset.category)).reduce<Record<string, LibraryPreset[]>>((all, preset) => { (all[categoryCatalog.deletedCategories.includes(preset.category) ? 'Other' : preset.category] ??= []).push(preset); return all; }, {}), [saved, q, categoryCatalog]);
  const catalogSections = useMemo(() => {
    const categories = [...new Set([...Object.keys(savedGroups), ...Object.keys(groups)])];
    const rank = new Map(categoryCatalog.categoryOrder.map((category, index) => [category, index]));
    return Object.entries(categories.reduce<Record<string, string[]>>((all, category) => { (all[categoryCatalog.assignments[category] ?? 'Other'] ??= []).push(category); return all; }, {})).map(([section, subcategories]) => [section, subcategories.sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity) || a.localeCompare(b))] as [string, string[]]).sort(([a], [b]) => (categoryCatalog.sections.indexOf(a) < 0 ? Infinity : categoryCatalog.sections.indexOf(a)) - (categoryCatalog.sections.indexOf(b) < 0 ? Infinity : categoryCatalog.sections.indexOf(b)) || a.localeCompare(b));
  }, [groups, savedGroups, categoryCatalog]);

  useEffect(() => {
    const load = () => { const library = loadLibrary(); setSaved(library.presets); setHidden(library.hidden); setCategoryCatalog(library.categories); };
    void initializeAccountLibrary().then(load); window.addEventListener('audiopatch-components-changed', load); window.addEventListener('storage', load);
    return () => { window.removeEventListener('audiopatch-components-changed', load); window.removeEventListener('storage', load); };
  }, []);
  useEffect(() => { if (selectedNodeId && selectedNodeIds.length === 1) { if (!window.matchMedia('(pointer: coarse)').matches) setOpen(true); setTab('project'); setProjectTab('inspector'); } }, [selectedNodeId, selectedNodeIds]);
  const center = () => { const rect = svgRef.current?.getBoundingClientRect(), viewport = useCanvasStore.getState().viewport; return { x: ((rect?.width ?? 1000) / 2 - viewport.x) / viewport.zoom, y: ((rect?.height ?? 700) / 2 - viewport.y) / viewport.zoom }; };
  const notify = (message: string) => { setNotice(message); };
  const download = (name: string, type: string, text: string) => { const anchor = document.createElement('a'); anchor.href = URL.createObjectURL(new Blob([text], { type })); anchor.download = name; anchor.click(); URL.revokeObjectURL(anchor.href); };
  const canvasData = () => canvasDataFromState(useCanvasStore.getState());
  const downloadView = async () => {
    if (!exportPassword) return notify('Set a password before downloading a view file');
    try { download('iko-connect-view.json', 'application/json', await protectedViewJson(canvasData(), exportPassword)); notify('Password-protected view file downloaded'); }
    catch { notify('Could not create the protected file. Try again.'); }
  };
  const openFile = async (file?: File) => {
    if (!file) return;
    try {
      const text = await file.text(); let document = await openCanvasFile(text);
      if (document === 'password-required') { const password = prompt('Password for this view file'); document = password ? await openCanvasFile(text, password) : null; }
      if (document && typeof document === 'object' && 'error' in document) notify(`${document.error} Your diagram has not been changed.`);
      else if (document && document !== 'password-required') {
        if (fileMode.current === 'import' && document.readOnly) notify('Read-only view files can only be opened');
        else {
          useCanvasStore.getState().clearNotice();
          onOpenCanvas(document, fileMode.current === 'import');
          const refused = useCanvasStore.getState().notice;
          notify(refused ? `${refused} Nothing was imported.` : fileMode.current === 'import' ? 'Canvas and spaces imported' : 'File opened');
        }
      } else notify('Could not open this iko-connect file');
    } catch { notify('Could not read this file. Your diagram has not been changed.'); }
  };
  const addProjectVlan = () => {
    const tag = Number(vlanTag), name = vlanName.trim();
    if (!Number.isInteger(tag) || tag < 1 || tag > 4094) return notify('VLAN ID must be between 1 and 4094');
    if (!name) return notify('Give the VLAN a name');
    if (s.vlans.some(vlan => vlan.tag === tag)) return notify(`VLAN ${tag} already exists`);
    s.addVlan(tag, name, vlanColor); setVlanName(''); setVlanTag(String(Math.min(4094, tag + 10))); notify(`VLAN ${tag} created`);
  };
  const editProjectVlan = (id: string) => {
    const vlan = s.vlans.find(item => item.id === id); if (!vlan) return;
    const tagText = prompt('VLAN ID (1–4094)', String(vlan.tag)); if (tagText == null) return;
    const tag = Number(tagText), name = prompt('VLAN name', vlan.name)?.trim();
    if (!Number.isInteger(tag) || tag < 1 || tag > 4094 || !name || s.vlans.some(item => item.id !== id && item.tag === tag)) return notify('Use a unique VLAN ID from 1 to 4094 and a name');
    s.updateVlan(id, { tag, name });
  };
  const exportSvg = () => {
    const svg = exportSnapshot(); if (!svg) return;
    svg.querySelectorAll('.route-edit-handles, .cable-reconnect-handles, .cable-reconnect-preview, .cable-selection-box').forEach(element => element.remove());
    svg.insertAdjacentHTML('afterbegin', `<title>Iko Connect diagram</title><metadata>${new Date().toISOString()}</metadata>`);
    download('audiopatch-diagram.svg', 'image/svg+xml', new XMLSerializer().serializeToString(svg));
  };
  const exportCsv = () => {
    const row = (values: string[]) => values.map(value => `"${value.replaceAll('"', '""')}"`).join(',');
    const { nodes, edges } = useCanvasStore.getState(), index = createGraphIndex(nodes);
    const lines = [row(['Source Device', 'Source Port', 'Signal Type', 'Target Device', 'Target Port', 'Notes'])];
    for (const edge of edges) { const resolved = resolveEdge(edge, index); if (resolved) lines.push(row([resolved.sourceNode.label, resolved.sourcePort.label, SIGNAL_TYPES[resolved.sourcePort.signalType].label, resolved.targetNode.label, resolved.targetPort.label, resolved.targetNode.notes ?? ''])); }
    download('audiopatch-connections.csv', 'text/csv', lines.join('\n'));
  };

  return <div className={`side-stack ${open ? '' : 'sidebar-collapsed'}`}><aside className={`toolbar ${selected ? 'expanded' : ''} ${open ? '' : 'collapsed'}`} aria-label="Editor sidebar">
    <Tabs value={tab} onValueChange={value => { setTab(value); if (value === 'project') setProjectTab('general'); }}>
      <div className="sidebar-topbar">{open && <TabsList className="tabs" aria-label="Sidebar sections"><TabsTrigger value="library">Library</TabsTrigger><TabsTrigger value="project">Project</TabsTrigger><TabsTrigger value="export">Export</TabsTrigger></TabsList>}<Button variant="ghost" size="icon-sm" className="sidebar-toggle" aria-label={open ? 'Hide sidebar' : 'Show sidebar'} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <PanelRightClose /> : <PanelRightOpen />}</Button></div>
      {open && <>
        {notice && <div className="notice" role="status" aria-live="polite"><span>{notice}</span><Button variant="ghost" size="icon-xs" aria-label="Dismiss notification" onClick={() => setNotice('')}><X /></Button></div>}
        <TabsContent value="library" className="tab-panel catalog"><div className="panel-heading"><h2>Add equipment</h2><p>Select a component to place it on the canvas.</p></div><label className="catalog-search-wrap"><Search /><Input className="catalog-search" aria-label="Search catalog" placeholder="Search devices and presets…" value={q} onChange={event => setQ(event.target.value)} /></label><a className={buttonVariants({ variant: 'outline', className: 'manage-library-link' })} href={`/app/library/${projectId ? `?from=${encodeURIComponent(`/app/${projectId}/`)}` : ''}`}>Manage library<ArrowUpRight /></a>
          <div className="node-list">{catalogSections.map(([section, categories]) => <details className="category-section" key={section} open><summary>{section}</summary><div className="category-list">{categories.map(category => <details className="library-category" key={category} open><summary>{category}</summary>{(savedGroups[category] ?? []).sort((a, b) => a.label.localeCompare(b.label)).map(preset => <div className="preset-row saved-preset" key={preset.id}><Button variant="ghost" className="preset-add" onClick={() => s.addCustomNode(preset.label, labels(preset.inputGroups), labels(preset.outputGroups), center(), preset.category, preset.templateId || preset.id, labels(preset.bidirectionalGroups ?? []), preset.emoji, preset.layout)}><span aria-hidden="true">{preset.emoji || '◆'}</span><span>{preset.label}<small>{preset.templateId ? 'Library override' : `${preset.inputGroups.reduce((total, group) => total + group.amount, 0)} in · ${preset.outputGroups.reduce((total, group) => total + group.amount, 0)} out`}</small></span></Button><a className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })} aria-label={`Specifications for ${preset.label}`} title="Specifications" href={specsUrl(preset.label, preset.manualUrl)} target="_blank" rel="noreferrer"><ArrowUpRight /></a></div>)}{(groups[category] ?? []).map(node => <div className="preset-row" key={node.id}><Button variant="ghost" className="preset-add" onClick={() => s.addNode(node.id, center())}><span aria-hidden="true">{node.icon}</span><span>{node.label}<small>Built-in device</small></span></Button><a className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })} aria-label={`Specifications for ${node.label}`} title="Specifications" href={specsUrl(node.label)} target="_blank" rel="noreferrer"><ArrowUpRight /></a></div>)}</details>)}</div></details>)}{!catalogSections.length && <p className="empty-state">No catalog entries match “{q}”.</p>}</div>
        </TabsContent>
        <TabsContent value="project"><Tabs value={projectTab} onValueChange={setProjectTab}><TabsList className="panel-subtabs" aria-label="Project tools"><TabsTrigger value="general">General</TabsTrigger><TabsTrigger value="inspector">Inspector</TabsTrigger></TabsList><TabsContent value="general" className="tab-panel project-panel">
          <section><h3>Diagram settings</h3><label>Port label layer<NativeSelect value={s.portLayer} onChange={event => s.setPortLayer(Number(event.target.value))}><option value={0}>Base names</option>{Array.from({ length: aliasLayers }, (_, index) => <option key={index + 1} value={index + 1}>Alias layer {index + 1}</option>)}</NativeSelect></label><div className="toolbar-actions"><Button variant="outline" size="sm" onClick={() => { const name = prompt('Space name'); if (name) s.addSpace(name); }}><Plus />Space</Button><Button variant="outline" size="sm" onClick={onAutoAlign}>Auto align</Button></div>{s.spaces.length > 0 && <div className="space-list">{s.spaces.map(space => <span key={space.name}><input aria-label={`${space.name} color`} type="color" value={space.color} onChange={event => s.updateSpace(space.name, { color: event.target.value })} />{space.name}<Button variant="ghost" size="icon-xs" aria-label={`Delete ${space.name}`} onClick={() => confirm(`Delete ${space.name}?`) && s.deleteSpace(space.name)}><X /></Button></span>)}</div>}<p className="shortcut-hint">Undo: ⌘/Ctrl Z · Redo: ⇧⌘/Ctrl Z</p></section><Separator />
          <section className="vlan-project"><h3>Network groups</h3><p>Create VLANs and assign Ethernet components.</p><form className="vlan-add" onSubmit={event => { event.preventDefault(); addProjectVlan(); }}><Input aria-label="VLAN ID" placeholder="ID" type="number" min="1" max="4094" value={vlanTag} onChange={event => setVlanTag(event.target.value)} /><Input aria-label="VLAN name" placeholder="VLAN name" value={vlanName} onChange={event => setVlanName(event.target.value)} /><input aria-label="VLAN color" title="VLAN color" type="color" value={vlanColor} onChange={event => setVlanColor(event.target.value)} /><Button size="sm" type="submit">Add</Button></form>{s.vlans.length ? <div className="vlan-list">{[...s.vlans].sort((a, b) => a.tag - b.tag).map(vlan => { const count = s.nodes.filter(node => node.vlanIds?.includes(vlan.id)).length, active = s.selectedVlanId === vlan.id; return <div className={`vlan-row ${active ? 'active' : ''}`} key={vlan.id}><Button variant="ghost" className="vlan-select" aria-pressed={active} onClick={() => s.selectVlan(active ? null : vlan.id)}><span className="vlan-swatch" style={{ background: vlan.color }} /><span><b>VLAN {vlan.tag}</b><small>{vlan.name} · {count} components</small></span></Button><input aria-label={`VLAN ${vlan.tag} color`} type="color" value={vlan.color} onChange={event => s.updateVlan(vlan.id, { color: event.target.value })} /><Button variant="ghost" size="sm" aria-label={`Edit VLAN ${vlan.tag}`} onClick={() => editProjectVlan(vlan.id)}>Edit</Button><Button variant="ghost" size="icon-sm" className="remove" aria-label={`Delete VLAN ${vlan.tag}`} onClick={() => confirm(`Delete VLAN ${vlan.tag}? Components will be unassigned.`) && s.deleteVlan(vlan.id)}><X /></Button></div>; })}</div> : <p className="empty-state">No VLANs yet.</p>}{s.selectedVlanId && <div className="vlan-members"><b>Assign Ethernet components</b>{s.nodes.filter(hasEthernetPort).sort((a, b) => a.label.localeCompare(b.label)).map(node => <label key={node.id}><input type="checkbox" checked={node.vlanIds?.includes(s.selectedVlanId!) ?? false} onChange={event => s.setNodeVlanAssignment(node.id, s.selectedVlanId!, event.target.checked)} />{node.label}</label>)}{!s.nodes.some(hasEthernetPort) && <p className="empty-state">Add a component with an Ethernet port to assign it.</p>}</div>}</section>
        </TabsContent><TabsContent value="inspector" className="component-inspector-panel">{selected ? <NodeInspector categories={categoryOptions} /> : <div className="inspector-empty"><h2>Component inspector</h2><p>Select equipment on the canvas to edit its properties, ports, and notes.</p></div>}</TabsContent></Tabs></TabsContent>
        <TabsContent value="export" className="tab-panel export-panel"><div className="panel-heading"><h2>Export & share</h2><p>Choose the format for your next handoff.</p></div>{projectId && csrfToken && <><ProjectShare projectId={projectId} csrfToken={csrfToken} automaticRouting={automaticRouting} prepare={prepareShare} /><Separator /></>}<section><h3>Diagram & schedule</h3><p>Scalable graphics or spreadsheet-ready connections.</p><div className="toolbar-actions"><Button variant="outline" size="sm" onClick={exportSvg}><FileDown />Download SVG</Button><Button variant="outline" size="sm" onClick={exportCsv}>Download CSV</Button></div></section><Separator /><section><h3>Open or import</h3><p>Open replaces this canvas. Import merges equipment and spaces.</p><div className="toolbar-actions"><Button variant="outline" size="sm" onClick={() => { fileMode.current = 'open'; fileInput.current?.click(); }}>Open file</Button><Button variant="outline" size="sm" onClick={() => { fileMode.current = 'import'; fileInput.current?.click(); }}>Import into canvas</Button></div><input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={event => { void openFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} /></section><Separator /><section><h3>Editable project</h3><p>Keep a local JSON copy you can reopen or import.</p><Button variant="outline" size="sm" onClick={() => download('iko-connect-edit.json', 'application/json', canvasJson(canvasData()))}>Download editable JSON</Button></section><Separator /><section><h3>Protected view</h3><p>Password-protected, viewer-only project.</p><label>Password<Input type="password" value={exportPassword} onChange={event => setExportPassword(event.target.value)} placeholder="Enter a password" /></label><Button size="sm" onClick={() => { void downloadView(); }}>Download protected view JSON</Button></section></TabsContent>
      </>}
    </Tabs>
  </aside></div>;
}

export default memo(FloatingToolbar);
