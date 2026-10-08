import type { CategoryCatalog, LibraryPreset } from '../components/library/libraryCatalog';
import { SIGNAL_TYPES } from '../nodes/NodeTypes';
export type LibraryDocument = { presets: LibraryPreset[]; hidden: string[]; categories: CategoryCatalog };
const text = (value: unknown, max = 200): value is string => typeof value === 'string' && value.length <= max;
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 1000 && value.every(item => text(item));
export function validateLibrary(input: unknown): LibraryDocument | null {
  const doc = input as LibraryDocument | null;
  if (!doc || !Array.isArray(doc.presets) || doc.presets.length > 1000 || !strings(doc.hidden)) return null;
  const cat = doc.categories;
  if (!cat || !strings(cat.sections) || !strings(cat.categoryOrder) || !strings(cat.deletedCategories)
    || !cat.assignments || typeof cat.assignments !== 'object' || Array.isArray(cat.assignments)
    || Object.keys(cat.assignments).length > 1000 || !Object.entries(cat.assignments).every(([key, value]) => text(key) && text(value))) return null;
  const ids = new Set<string>();
  for (const preset of doc.presets) {
    if (!preset || !text(preset.id, 128) || !preset.id || ids.has(preset.id) || !text(preset.label) || !text(preset.category)
      || preset.emoji != null && !text(preset.emoji, 100) || preset.manualUrl != null && !text(preset.manualUrl, 2000)
      || preset.templateId != null && !text(preset.templateId, 128)
      || preset.layout != null && !['patchbay', 'ethernet-switch'].includes(preset.layout)) return null;
    ids.add(preset.id);
    const groups = [preset.inputGroups, preset.outputGroups, preset.bidirectionalGroups ?? []];
    if (!groups.every(list => Array.isArray(list) && list.length <= 256 && list.every(group => group && text(group.type)
      && Number.isInteger(group.amount) && group.amount >= 0 && group.amount <= 256
      && (group.signalType == null || Object.hasOwn(SIGNAL_TYPES, group.signalType))
      && (group.position == null || ['left', 'right', 'top', 'bottom'].includes(group.position))
      && (group.groupId == null || text(group.groupId, 128))))
      || groups.flat().reduce((sum, group) => sum + group.amount, 0) > 256) return null;
  }
  return doc;
}
