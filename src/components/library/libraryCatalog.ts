import { NODE_TYPES, recognizedLayout, templateSignal } from '../../nodes/NodeTypes';
import type { NodeTemplate } from '../../nodes/NodeTypes';
import { portSide } from '../canvas/geometry';
import { moveGroups } from '../ports/portGroups';
import type { Columns, GroupMove } from '../ports/portGroups';
import type { Node, Port, SignalType } from '../../types/graph';

export type LibraryPortGroup = { type: string; amount: number; signalType?: SignalType; position?: 'left' | 'right' | 'top' | 'bottom'; groupId?: string };
export type LibraryPreset = { id: string; label: string; category: string; emoji?: string; manualUrl?: string; inputGroups: LibraryPortGroup[]; outputGroups: LibraryPortGroup[]; bidirectionalGroups?: LibraryPortGroup[]; templateId?: string; layout?: Node['layout'] };
export type CategoryCatalog = { sections: string[]; assignments: Record<string, string>; categoryOrder: string[]; deletedCategories: string[] };

export const templateGroups = (labels: string[]): LibraryPortGroup[] => labels.map(label => {
  const match = label.match(/^(.*?)(\d+)-(\d+)(.*)$/);
  const type = match ? `${match[1]}${match[4]}`.replace(/\s{2,}/g, ' ').trim() : label;
  return { type, amount: match ? Number(match[3]) - Number(match[2]) + 1 : 1, signalType: templateSignal(type) };
});

export const normalizePreset = (preset: LibraryPreset): LibraryPreset => {
  const layout = recognizedLayout(preset.layout, preset.category, preset.templateId ?? preset.id);
  const normalize = (groups: LibraryPortGroup[] = []) => groups.map(group => ({ ...group, signalType: group.signalType ?? templateSignal(group.type) }));
  const inputGroups = normalize(preset.inputGroups), outputGroups = normalize(preset.outputGroups), bidirectionalGroups = normalize(preset.bidirectionalGroups);
  return { ...preset, category: preset.category || 'Custom', layout,
    // Patch groups with an explicit face retain the capability chosen in the editor.
    inputGroups: layout === 'patchbay' ? inputGroups.filter(group => group.position) : inputGroups,
    outputGroups: layout === 'patchbay' ? outputGroups.filter(group => group.position) : outputGroups,
    bidirectionalGroups: layout === 'patchbay' ? [...inputGroups.filter(group => !group.position).map(group => ({ ...group, position: 'left' as const })), ...outputGroups.filter(group => !group.position).map(group => ({ ...group, position: 'right' as const })), ...bidirectionalGroups] : bidirectionalGroups,
  };
};

export type LibraryEditorGroup = LibraryPortGroup & { side: Port['side'] };
export const presetColumns = (preset: LibraryPreset): Columns<LibraryEditorGroup> => {
  const all: LibraryEditorGroup[] = [...preset.inputGroups.map(group => ({ ...group, side: 'input' as const })), ...preset.outputGroups.map(group => ({ ...group, side: 'output' as const })), ...(preset.bidirectionalGroups ?? []).map(group => ({ ...group, side: 'bidirectional' as const }))];
  return { input: all.filter(group => portSide(group, preset.layout) === 'input'), output: all.filter(group => portSide(group, preset.layout) === 'output') };
};
export const withPresetColumns = (preset: LibraryPreset, columns: Columns<LibraryEditorGroup>): LibraryPreset => {
  const all = [...columns.input, ...columns.output];
  const stored = (side: Port['side']) => all.filter(group => group.side === side).map(({ side: _side, ...group }) => group);
  return { ...preset, inputGroups: stored('input'), outputGroups: stored('output'), bidirectionalGroups: stored('bidirectional') };
};

export const movePresetGroup = (preset: LibraryPreset, move: GroupMove): { preset: LibraryPreset; index: number } | string | undefined => {
  const columns = presetColumns(preset);
  if (preset.layout === 'ethernet-switch' && columns[move.from.side]?.[move.from.index]?.signalType === 'ethernet' && move.to.side === 'input') return 'Ethernet connectors always stay on the bottom.';
  const proposed = moveGroups(columns, move, preset.layout);
  if (proposed === columns) return undefined;
  const target = proposed[move.to.side];
  const requestedIndex = move.to.boundary - (move.from.side === move.to.side && move.from.index < move.to.boundary ? 1 : 0);
  const incoming = target[requestedIndex];
  // ponytail: preserve existing preset capability blocks; mixed interleaving needs explicit order metadata.
  const legacyCapabilityBlockRank = (side: Port['side']) => side === 'input' ? 0 : side === 'output' ? 1 : 2;
  if (move.from.side === move.to.side && target.some((group, index) => index > 0 && legacyCapabilityBlockRank(group.side) < legacyCapabilityBlockRank(target[index - 1].side)))
    return 'Saved presets keep groups in input, output, then bidirectional capability blocks; reorder within a block or move to another column.';
  const index = target.filter(group => legacyCapabilityBlockRank(group.side) < legacyCapabilityBlockRank(incoming.side)).length
    + target.slice(0, requestedIndex).filter(group => group.side === incoming.side).length;
  return { preset: withPresetColumns(preset, proposed), index };
};

export const presetFromTemplate = (template: NodeTemplate): LibraryPreset => normalizePreset({
  id: crypto.randomUUID(), templateId: template.id, label: template.label, category: template.category, emoji: template.icon, layout: template.layout,
  inputGroups: templateGroups(template.defaultInputs), outputGroups: templateGroups(template.defaultOutputs),
  bidirectionalGroups: templateGroups(template.defaultBidirectional ?? []).map(group => ({ ...group, position: template.layout === 'ethernet-switch' ? 'bottom' : 'left' })),
});

export const COMPONENTS_KEY = 'audiopatch-components';
export const HIDDEN_KEY = 'audiopatch-hidden-components';
export const CATEGORY_KEY = 'audiopatch-category-catalog';

export const CATEGORY_SECTIONS: Record<string, string> = {
  'Audio Consoles': 'Audio', 'Audio Interfaces / Converters': 'Audio', 'Processors / DSP': 'Audio', Monitoring: 'Audio',
  Infrastructure: 'Infrastructure', 'Video Switchers': 'Video', 'Video Routers': 'Video', 'Broadcast Cameras': 'Video',
  'Playback / Recording': 'Computers', 'Intercom / Comms': 'Communications', 'Patch Bays': 'Infrastructure', Custom: 'Custom',
};

export const defaultCategoryCatalog = (): CategoryCatalog => ({ sections: [...new Set([...Object.values(CATEGORY_SECTIONS), 'Other'])], assignments: { ...CATEGORY_SECTIONS }, categoryOrder: Object.keys(CATEGORY_SECTIONS), deletedCategories: [] });

export const libraryAccount = () => typeof document === 'undefined' ? '' : document.querySelector<HTMLMetaElement>('meta[name="iko-account"]')?.content ?? '';
export const libraryKey = (key: string) => libraryAccount() ? `${key}:${libraryAccount()}` : key;
const memory = new Map<string, {presets: LibraryPreset[]; hidden: string[]; categories: CategoryCatalog}>();
let persistAccount: (() => void) | undefined;
export const registerLibraryPersistence = (persist: () => void) => { persistAccount = persist; };
const array = <T>(key: string, legacy = false): T[] => {
 try { const value = JSON.parse(localStorage.getItem(legacy ? key : libraryKey(key)) ?? '[]'); return Array.isArray(value) ? value : []; } catch { return []; }
};
export const loadLibrary = (legacy = false) => {
 if (!legacy && libraryAccount() && memory.has(libraryAccount())) return memory.get(libraryAccount())!;
 const presets = array<LibraryPreset>(COMPONENTS_KEY, legacy).map(normalizePreset), hidden = array<string>(HIDDEN_KEY, legacy);
 let categories = defaultCategoryCatalog();
 try {
  const stored = JSON.parse(localStorage.getItem(legacy ? CATEGORY_KEY : libraryKey(CATEGORY_KEY)) ?? 'null') as Partial<CategoryCatalog> | null;
  if (stored && Array.isArray(stored.sections) && stored.assignments) categories = {
   sections: [...new Set([...categories.sections, ...stored.sections])], assignments: {...categories.assignments, ...stored.assignments},
   categoryOrder: [...new Set([...(stored.categoryOrder ?? []), ...categories.categoryOrder, ...Object.keys(stored.assignments)])], deletedCategories: stored.deletedCategories ?? [],
  };
 } catch { /* Keep defaults. */ }
 return {presets, hidden, categories};
};
export const writeLibraryCache = (library: ReturnType<typeof loadLibrary>) => {
 if (libraryAccount()) memory.set(libraryAccount(), library);
 try {
  localStorage.setItem(libraryKey(COMPONENTS_KEY), JSON.stringify(library.presets.map(normalizePreset)));
  localStorage.setItem(libraryKey(HIDDEN_KEY), JSON.stringify(library.hidden));
  localStorage.setItem(libraryKey(CATEGORY_KEY), JSON.stringify(library.categories));
  return true;
 } catch { return false; }
};
export const saveLibrary = (presets: LibraryPreset[], hidden: string[], categories: CategoryCatalog) => {
 const library = {presets, hidden, categories};
 if (JSON.stringify(library) === JSON.stringify(loadLibrary())) return;
 writeLibraryCache(library);
 persistAccount?.();
 window.dispatchEvent(new Event('audiopatch-components-changed'));
};

export const allLibraryCategories = (presets: LibraryPreset[]) => [...new Set([...NODE_TYPES.map(node => node.category), ...presets.map(preset => preset.category), 'Custom', 'Other'])].sort();
