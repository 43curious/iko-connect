import { afterEach, describe, expect, it } from 'vitest';
import { NODE_TYPES } from '../../nodes/NodeTypes';
import { COMPONENTS_KEY, defaultCategoryCatalog, loadLibrary, movePresetGroup, normalizePreset, presetColumns, presetFromTemplate, saveLibrary, templateGroups, withPresetColumns } from './libraryCatalog';
import { groupCapability } from '../ports/portGroups';

it('creates independent editable built-in overrides with their ports, signals, and icon', () => {
  const template = NODE_TYPES.find(node => node.id === 'yamaha-tf1')!;
  const preset = presetFromTemplate(template);
  expect(preset).toMatchObject({ templateId: template.id, label: template.label, category: template.category, emoji: template.icon });
  expect(preset.inputGroups.map(group => group.amount)).toEqual([16, 4, 16]);
  expect(preset.outputGroups.map(group => group.signalType)).toEqual(['analog_audio', 'analog_audio', 'dante', 'analog_audio']);
  expect(preset.id).not.toBe(presetFromTemplate(template).id);
  preset.inputGroups[0].amount = 2;
  expect(presetFromTemplate(template).inputGroups[0].amount).toBe(16);
  expect(template.defaultInputs[0]).toBe('CH 1-16 XLR');
  expect(templateGroups(['LINE 5-8', 'AES IN'])).toEqual([
    { type: 'LINE', amount: 4, signalType: 'analog_audio' },
    { type: 'AES IN', amount: 1, signalType: 'digital_audio' },
  ]);
  const ethernet = presetFromTemplate(NODE_TYPES.find(node => node.id === 'ethernet-switch')!);
  expect(ethernet.bidirectionalGroups).toEqual([{ type: 'ETH', amount: 24, signalType: 'ethernet', position: 'bottom' }]);
  expect(ethernet.inputGroups).toEqual([]);
  expect(ethernet.outputGroups).toEqual([]);
});

afterEach(() => { Reflect.deleteProperty(globalThis, 'localStorage'); Reflect.deleteProperty(globalThis, 'window'); });

it.each(['Custom', 'Patch Bays'])('persists bidirectional toggles and their physical faces in %s presets', category => {
  const preset = normalizePreset({ id: 'custom-patch', label: 'Custom patch', category, inputGroups: [{ type: 'SDI A', amount: 2 }], outputGroups: [{ type: 'SDI B', amount: 2 }] });
  const columns = presetColumns(preset);
  const edited = withPresetColumns(preset, {
    input: columns.input.map(group => ({ ...group, ...groupCapability(true, 'input', preset.layout) })),
    output: columns.output.map(group => ({ ...group, ...groupCapability(false, 'output', preset.layout) })),
  });
  const saved = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { dispatchEvent: () => true } });
  saveLibrary([edited], [], defaultCategoryCatalog());
  const reloaded = loadLibrary().presets[0];
  expect(reloaded).toEqual(edited);
  expect(presetColumns(reloaded).input[0]).toMatchObject({ side: 'bidirectional', position: 'left', amount: 2 });
  expect(presetColumns(reloaded).output[0]).toMatchObject({ side: 'output', amount: 2 });
  const moved = movePresetGroup(reloaded, { from: { side: 'input', index: 0 }, to: { side: 'output', boundary: 1 } });
  if (typeof moved !== 'object') throw new Error('Expected accepted move');
  expect(presetColumns(moved.preset).output[1]).toMatchObject({ side: 'bidirectional', position: 'right' });
});

it('keeps patch counts and faces through preset projection, rename, persistence and insertion', () => {
  const patch = presetFromTemplate(NODE_TYPES.find(node => node.id === 'audio-patchbay-48')!);
  expect(patch.layout).toBe('patchbay');
  expect(patch.inputGroups).toEqual([]); expect(patch.outputGroups).toEqual([]);
  expect(patch.bidirectionalGroups).toEqual([
    { type: 'IN', amount: 48, signalType: 'analog_audio', position: 'left' },
    { type: 'OUT', amount: 48, signalType: 'analog_audio', position: 'right' },
  ]);
  const columns = presetColumns(patch);
  expect(columns.input[0].side).toBe('bidirectional'); expect(columns.output[0].side).toBe('bidirectional');
  expect(withPresetColumns(patch, columns)).toEqual(patch);
  expect(presetFromTemplate(NODE_TYPES.find(node => node.id === 'video-patchbay-32')!).bidirectionalGroups?.map(group => group.amount)).toEqual([32, 32]);
  const saved = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { dispatchEvent: () => true } });
  saveLibrary([{ ...patch, category: 'Renamed' }], [], defaultCategoryCatalog());
  expect(loadLibrary().presets[0]).toEqual({ ...patch, category: 'Renamed' });
  saved.set(COMPONENTS_KEY, JSON.stringify([{ ...patch, layout: 'arbitrary' }]));
  expect(loadLibrary().presets[0].layout).toBeUndefined();
  const custom = normalizePreset({ id: 'room', label: 'Room', category: 'Patch Bays', inputGroups: [{ type: 'XLR', amount: 3 }], outputGroups: [{ type: 'ETH', amount: 3 }] });
  expect(custom.layout).toBe('patchbay'); expect(custom.bidirectionalGroups?.map(group => group.position)).toEqual(['left', 'right']);
});

describe('legacy preset movement', () => {
  it.each(['input', 'output', 'bidirectional'] as const)('projects and moves legacy switch %s groups physically, retaining raw metadata', side => {
    for (const position of [undefined, 'top', 'bottom', 'right'] as const) {
      const raw = { type: '  RAW POWER  ', amount: 2, signalType: 'power' as const, groupId: 'legacy', ...(position === undefined ? {} : { position }) };
      const preset = { id: 'switch', label: 'Legacy', category: 'Infrastructure', layout: 'ethernet-switch' as const,
        inputGroups: side === 'input' ? [raw] : [], outputGroups: side === 'output' ? [raw] : [], bidirectionalGroups: side === 'bidirectional' ? [raw] : [] };
      const before = structuredClone(preset), from = position === 'bottom' ? 'output' : 'input', to = from === 'input' ? 'output' : 'input';
      expect(presetColumns(preset)[from]).toEqual([{ ...raw, side }]);
      expect(presetColumns(preset)[to]).toEqual([]);
      const result = movePresetGroup(preset, { from: { side: from, index: 0 }, to: { side: to, boundary: 0 } });
      if (typeof result !== 'object') throw new Error('Expected physical move');
      expect(result.index).toBe(0);
      expect(presetColumns(result.preset)[to]).toEqual([{ ...raw, side, position: to === 'input' ? 'top' : 'bottom' }]);
      expect(preset).toEqual(before);
    }
  });

  it('rejects switch input/output block interleaving and returns the accepted physical transfer index', () => {
    const preset = { id: 'switch', label: 'Legacy', category: 'Infrastructure', layout: 'ethernet-switch' as const,
      inputGroups: [{ type: 'POWER', amount: 1, signalType: 'power' as const }],
      outputGroups: [{ type: 'OUT', amount: 1 }, { type: 'BOTTOM', amount: 1, position: 'bottom' as const }],
      bidirectionalGroups: [{ type: 'ETH', amount: 1, position: 'top' as const }] };
    const before = structuredClone(preset);
    expect(presetColumns(preset).input.map(group => group.side)).toEqual(['input', 'output', 'bidirectional']);
    expect(movePresetGroup(preset, { from: { side: 'input', index: 1 }, to: { side: 'input', boundary: 0 } })).toMatch(/capability blocks/);
    expect(preset).toEqual(before);
    const result = movePresetGroup(preset, { from: { side: 'input', index: 0 }, to: { side: 'output', boundary: 1 } });
    if (typeof result !== 'object') throw new Error('Expected physical move');
    expect(result.index).toBe(0);
    expect(presetColumns(result.preset).output[0]).toEqual({ ...preset.inputGroups[0], side: 'input', position: 'bottom' });
  });
  const mixedPreset = () => ({
    id: 'mixed', label: 'Mixed', category: 'Custom',
    inputGroups: [{ type: 'MIC', amount: 2, signalType: 'analog_audio' as const }],
    outputGroups: [{ type: 'OUT', amount: 1, signalType: 'analog_audio' as const }],
    bidirectionalGroups: [
      { type: 'ETH A', amount: 4, signalType: 'ethernet' as const, position: 'right' as const },
      { type: 'ETH B', amount: 3, signalType: 'ethernet' as const, position: 'right' as const },
    ],
  });

  it('accepts fixed cross-column transfers at their actual capability-block index', () => {
    const preset = mixedPreset(), before = structuredClone(preset);
    const result = movePresetGroup(preset, { from: { side: 'input', index: 0 }, to: { side: 'output', boundary: 3 } });
    expect(typeof result).toBe('object');
    if (typeof result !== 'object') throw new Error('Expected accepted move');
    expect(result.index).toBe(1);
    expect(presetColumns(result.preset).output.map(group => [group.type, group.side])).toEqual([
      ['OUT', 'output'], ['MIC', 'output'], ['ETH A', 'bidirectional'], ['ETH B', 'bidirectional'],
    ]);
    expect(result.preset.outputGroups[1]).toEqual(before.inputGroups[0]);
    expect(result.preset.bidirectionalGroups).toEqual(before.bidirectionalGroups);
    expect(preset).toEqual(before);
  });

  it('normalizes bidirectional cross-column insertion without weakening capability', () => {
    const preset = mixedPreset();
    const result = movePresetGroup(preset, { from: { side: 'output', index: 2 }, to: { side: 'input', boundary: 0 } });
    if (typeof result !== 'object') throw new Error('Expected accepted move');
    expect(result.index).toBe(1);
    expect(presetColumns(result.preset).input[1]).toEqual({ ...preset.bidirectionalGroups[1], side: 'bidirectional', position: 'left' });
    expect(result.preset.inputGroups).toEqual(preset.inputGroups);
    expect(result.preset.outputGroups).toEqual(preset.outputGroups);
  });

  it.each([
    { from: { side: 'output' as const, index: 1 }, to: { side: 'output' as const, boundary: 0 } },
    { from: { side: 'output' as const, index: 0 }, to: { side: 'output' as const, boundary: 3 } },
  ])('rejects unsupported same-column interleaving without mutation: %j', move => {
    const preset = mixedPreset(), before = structuredClone(preset);
    expect(movePresetGroup(preset, move)).toBe('Saved presets keep groups in input, output, then bidirectional capability blocks; reorder within a block or move to another column.');
    expect(preset).toEqual(before);
  });

  it.each(['fixed', 'bidirectional'])('allows reorder within a %s capability block', capability => {
    const preset = mixedPreset();
    preset.outputGroups.push({ type: 'OUT B', amount: 2, signalType: 'analog_audio' });
    const start = capability === 'fixed' ? 0 : 2;
    const result = movePresetGroup(preset, { from: { side: 'output', index: start + 1 }, to: { side: 'output', boundary: start } });
    if (typeof result !== 'object') throw new Error('Expected accepted move');
    expect(result.index).toBe(start);
    expect(presetColumns(result.preset).output.map(group => group.type)).toEqual(capability === 'fixed'
      ? ['OUT B', 'OUT', 'ETH A', 'ETH B'] : ['OUT', 'OUT B', 'ETH B', 'ETH A']);
  });

  it.each(['yamaha-tf1', 'audio-patchbay-48'])('keeps ordinary and patch transfers unchanged: %s', id => {
    const preset = presetFromTemplate(NODE_TYPES.find(node => node.id === id)!);
    const target = presetColumns(preset).output;
    const result = movePresetGroup(preset, { from: { side: 'input', index: 0 }, to: { side: 'output', boundary: target.length } });
    if (typeof result !== 'object') throw new Error('Expected accepted move');
    expect(result.index).toBe(target.length);
    const moved = presetColumns(result.preset).output[result.index];
    expect(moved.side).toBe(preset.layout ? 'bidirectional' : 'output');
    expect(moved.position).toBe(preset.layout === 'ethernet-switch' ? 'bottom' : preset.layout === 'patchbay' ? 'right' : undefined);
  });
  it('keeps switch Ethernet presets on the bottom', () => {
    const preset = presetFromTemplate(NODE_TYPES.find(node => node.id === 'ethernet-switch')!);
    expect(presetColumns(preset).input).toEqual([]);
    expect(presetColumns(preset).output[0].signalType).toBe('ethernet');
    expect(movePresetGroup(preset, { from: { side: 'output', index: 0 }, to: { side: 'input', boundary: 0 } })).toMatch(/bottom/);
  });
});

describe('library catalog defaults', () => {
  it('keeps an Other fallback and assigns built-in categories to sections', () => {
    const catalog = defaultCategoryCatalog();
    expect(catalog.sections).toContain('Other');
    expect(catalog.assignments.Infrastructure).toBe('Infrastructure');
    expect(catalog.categoryOrder).toContain('Audio Consoles');
  });
});
