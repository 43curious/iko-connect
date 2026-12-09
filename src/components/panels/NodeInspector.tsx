import { initializeAccountLibrary } from '../library/accountLibrary';
import { useEffect, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { CATEGORY_COLORS, recognizedLayout } from '../../nodes/NodeTypes';
import PortGroupEditor from '../ports/PortGroupEditor';
import { compact, groupPlacement, liveGroupsBySide, moveLivePorts } from '../ports/portGroups';
import type { LivePortGroup as PortGroup } from '../ports/portGroups';
import { loadLibrary, saveLibrary, withPresetColumns } from '../library/libraryCatalog';
import { useCanvasStore } from '../../store/canvasStore';
import { hasEthernetPort } from '../../types/graph';
import type { Port } from '../../types/graph';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { NativeSelect } from '../ui/native-select';
import { Textarea } from '../ui/textarea';
import { ChevronDown, Save, Trash2 } from 'lucide-react';

const labelFor = (group: PortGroup, index: number) => group.before && compact(`${group.before}${group.after ?? ''}`) === group.type ? `${group.before}${index + 1}${group.after ?? ''}` : group.amount === 1 ? (group.type || 'PORT') : `${group.type || 'PORT'} ${index + 1}`;
const buildPorts = (groups: PortGroup[]): Port[] => groups.flatMap(group => Array.from({ length: Math.max(0, group.amount) }, (_, index) => ({ id: group.ids[index] ?? crypto.randomUUID(), label: labelFor(group, index), side: group.side, position: group.position, signalType: group.signalType, aliases: group.aliases[index], groupId: group.groupId })));

export default function NodeInspector({ categories }: { categories: string[] }) {
  const selectedNodeId = useCanvasStore(state => state.selectedNodeId);
  const node = useCanvasStore(useShallow(state => { const selected = state.nodes.find(item => item.id === selectedNodeId); return selected ? { id: selected.id, label: selected.label, category: selected.category, headerColor: selected.headerColor, catalogId: selected.catalogId, layout: selected.layout, ethernetFace: selected.ethernetFace, ports: selected.ports, space: selected.space, vlanIds: selected.vlanIds, notes: selected.notes } : null; }));
  const updateNode = useCanvasStore(state => state.updateNode), deleteNode = useCanvasStore(state => state.deleteNode);
  const beginTransaction = useCanvasStore(state => state.beginTransaction), commitTransaction = useCanvasStore(state => state.commitTransaction);
  const portLayer = useCanvasStore(state => state.portLayer), setPortLayer = useCanvasStore(state => state.setPortLayer);
  const spaces = useCanvasStore(state => state.spaces), vlans = useCanvasStore(state => state.vlans), setNodeVlanAssignment = useCanvasStore(state => state.setNodeVlanAssignment);
  useEffect(() => () => useCanvasStore.getState().commitTransaction(), [selectedNodeId]);
  const layout = node ? recognizedLayout(node.layout, node.category, node.catalogId) : undefined;
  const groups = useMemo(() => liveGroupsBySide(node?.ports ?? [], layout), [node?.ports, layout]);
  if (!node) return null;
  const nameLayers = Math.min(10, Math.max(1, portLayer, ...node.ports.map(port => (port.aliases?.length ?? 0) + 1)));
  const replaceGroup = (group: PortGroup | undefined, replacement: PortGroup[] = []) => {
    const ids = new Set(group?.ids ?? []), inserted = buildPorts(replacement);
    const first = group ? node.ports.findIndex(port => ids.has(port.id)) : node.ports.length;
    const ports = node.ports.filter(port => !ids.has(port.id));
    ports.splice(Math.max(0, first), 0, ...inserted);
    updateNode(node.id, { ports });
  };
  const patchAlias = (id: string, value: string) => updateNode(node.id, { ports: node.ports.map(port => port.id === id ? { ...port, aliases: Object.assign([...(port.aliases ?? [])], { [portLayer - 1]: value }) } : port) });
  const savePreset = async () => {
    await initializeAccountLibrary();
    const library = loadLibrary(), saved = library.presets;
    const preset = withPresetColumns({ id: crypto.randomUUID(), label: node.label, category: node.category || 'Custom', layout, inputGroups: [], outputGroups: [] }, groups);
    saveLibrary([...saved.filter(item => item.label !== preset.label || (item.category || 'Custom') !== preset.category), preset], library.hidden, library.categories);
    updateNode(node.id, { catalogId: preset.id }); window.dispatchEvent(new Event('audiopatch-components-changed'));
  };

  return <section key={node.id} className="inspector" aria-label="Component inspector" onFocusCapture={event => { if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) beginTransaction(); }} onBlurCapture={event => { if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) commitTransaction(); }}>
    <div className="panel-heading"><h2>Component inspector</h2></div>
    <div className="inspector-properties">
      <div className="inspector-name-row">
        <label>Name<Input maxLength={200} value={node.label} onChange={event => updateNode(node.id, { label: event.target.value })} /></label>
        <label className="inspector-color"><span className="sr-only">Color</span><Input type="color" title="Component color" value={node.headerColor} onChange={event => updateNode(node.id, { headerColor: event.target.value })} /></label>
      </div>
      <div className="inspector-field-pair">
        <label>Category<NativeSelect value={node.category} onChange={event => updateNode(node.id, { category: event.target.value, headerColor: CATEGORY_COLORS[event.target.value] ?? CATEGORY_COLORS.Custom })}>{categories.map(category => <option key={category}>{category}</option>)}</NativeSelect></label>
        <label>Space<NativeSelect value={node.space ?? ''} onChange={event => updateNode(node.id, { space: event.target.value })}><option value="">No space</option>{spaces.map(space => <option key={space.name} value={space.name}>{space.name}</option>)}</NativeSelect></label>
      </div>
      {layout === 'ethernet-switch' && <div className="inspector-field-pair">
        <label>Ethernet ports<NativeSelect value={node.ethernetFace ?? 'bottom'} onChange={event => updateNode(node.id, { ethernetFace: event.target.value === 'top' ? 'top' : undefined })}><option value="bottom">Facing down</option><option value="top">Facing up</option></NativeSelect></label>
      </div>}
    </div>
    <details className="inspector-section inspector-ports" open><summary><span>Ports</span><span className="inspector-section-meta">{node.ports.length}</span><ChevronDown aria-hidden="true" /></summary>
      <PortGroupEditor key={node.id} compact layout={layout} groups={groups}
        onMove={move => {
          const state = useCanvasStore.getState();
          const ports = moveLivePorts(state.nodes, state.edges, node.id, move, groups[move.from.side][move.from.index]?.ids ?? []);
          if (typeof ports === 'string') return ports;
          if (ports) { state.commitTransaction(); state.updateNode(node.id, { ports }); }
        }}
        onPatch={(side, index, patch) => {
          const group = groups[side][index];
          if (patch.side) {
            const ids = new Set(group.ids);
            commitTransaction();
            updateNode(node.id, { ports: node.ports.map(port => ids.has(port.id) ? { ...port, side: patch.side!, position: patch.position ?? port.position } : port) });
          } else replaceGroup(group, [{ ...group, ...patch }]);
        }}
        onAdd={side => replaceGroup(undefined, [{ ...groupPlacement(layout ? 'bidirectional' : side, side, layout), type: layout === 'ethernet-switch' && side === 'output' ? 'ETHERNET' : `NEW ${side.toUpperCase()}`, amount: 1, signalType: layout === 'ethernet-switch' && side === 'output' ? 'ethernet' : 'analog_audio', ids: [], aliases: [], groupId: crypto.randomUUID() }])}
        onRemove={(side, index) => replaceGroup(groups[side][index])} />
    </details>
    <details className="inspector-section"><summary><span>Port name layers</span><span className="inspector-section-meta">{portLayer ? `Layer ${portLayer}` : 'Base names'}</span><ChevronDown aria-hidden="true" /></summary><div className="inspector-section-body"><label>Port name overlay<NativeSelect value={portLayer} onChange={event => setPortLayer(Number(event.target.value))}><option value={0}>Base port names</option>{Array.from({ length: nameLayers }, (_, index) => <option key={index + 1} value={index + 1}>Name layer {index + 1}</option>)}</NativeSelect></label>{portLayer > 0 && <div className="name-layer-editor">{node.ports.map(port => <label className="alias-edit" key={port.id}>{port.label}<Input maxLength={200} placeholder={port.label} value={port.aliases?.[portLayer - 1] ?? ''} onChange={event => patchAlias(port.id, event.target.value)} /></label>)}</div>}</div></details>
    {hasEthernetPort(node) && <details className="inspector-section"><summary><span>VLAN assignments</span><span className="inspector-section-meta">{vlans.filter(vlan => node.vlanIds?.includes(vlan.id)).length} assigned</span><ChevronDown aria-hidden="true" /></summary><div className="inspector-section-body vlan-assignments">{vlans.length ? [...vlans].sort((a, b) => a.tag - b.tag).map(vlan => <label key={vlan.id}><input type="checkbox" checked={node.vlanIds?.includes(vlan.id) ?? false} onChange={event => setNodeVlanAssignment(node.id, vlan.id, event.target.checked)} /><span className="vlan-swatch" style={{ background: vlan.color }} />VLAN {vlan.tag} · {vlan.name}</label>) : <p className="empty-state">Create a VLAN in Project to assign this component.</p>}</div></details>}
    <details className="inspector-section"><summary><span>Notes</span><span className="inspector-section-meta inspector-note-preview">{node.notes?.trim() || 'Add a note'}</span><ChevronDown aria-hidden="true" /></summary><div className="inspector-section-body"><label className="inspector-notes"><span className="sr-only">Notes</span><Textarea value={node.notes ?? ''} onChange={event => updateNode(node.id, { notes: event.target.value })} placeholder="Installation notes, locations, or references…" /></label></div></details>
    <div className="inspector-actions"><Button variant="outline" size="sm" className="save-component-preset" onClick={savePreset}><Save />Save as preset</Button><Button variant="ghost" size="icon-sm" className="inspector-delete" aria-label="Delete component" title="Delete component" onClick={() => confirm('Delete this component?') && deleteNode(node.id)}><Trash2 /></Button></div>
  </section>;
}
