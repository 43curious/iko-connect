import { expect, it } from 'vitest';
import { SIGNAL_TYPES } from '../nodes/NodeTypes';
import type { Port, SignalType } from '../types/graph';
import { CABLE_CATEGORIES } from './cableCategories';
import { CABLE_HIGHLIGHT_GROUPS, isCableDimmed, matchesCable, parseHighlight } from './cableHighlight';

const port = (signalType: SignalType, label = '', aliases: string[] = []): Port => ({ id: 'port', side: 'output', signalType, label, aliases });

it('matches registry filters using source metadata and base connector tokens, with filtering taking precedence over selection', () => {
  const options = CABLE_HIGHLIGHT_GROUPS.flatMap(group => group.options);
  expect(CABLE_HIGHLIGHT_GROUPS.map(group => group.label)).toEqual(['Families', 'Signals', 'Connectors']);
  expect(new Set(options.map(option => option.id)).size).toBe(options.length);
  expect(options.filter(option => option.highlight.kind === 'category').map(option => option.highlight.value).sort()).toEqual([...CABLE_CATEGORIES].sort());
  expect(options.filter(option => option.highlight.kind === 'signal').map(option => option.highlight.value).sort()).toEqual(Object.keys(SIGNAL_TYPES).sort());
  expect(options.find(option => option.id === 'signal:dante')?.label).toBe('Dante / NDI');
  for (const option of options) expect(parseHighlight(option.id)).toBe(option.highlight);
  for (const unknown of ['', 'all', 'signal:bogus', 'connector:rca', 'signal:sdi:extra', 'SIGNAL:SDI', '__proto__']) expect(parseHighlight(unknown)).toBeNull();

  const neutral = port('analog_audio', 'LINE OUT', ['XLR alias', 'NDI', 'SDI']);
  for (const option of options) {
    if (option.highlight.kind !== 'signal') continue;
    const source = port(option.highlight.value, 'Misleading XLR SDI NDI label');
    expect(matchesCable(option.highlight, source, neutral)).toBe(true);
    expect(matchesCable(option.highlight, port(option.highlight.value === 'sdi' ? 'hdmi' : 'sdi'), source)).toBe(false);
  }
  const familyCases: [SignalType, string, string][] = [
    ['analog_audio', '', 'audio'], ['digital_audio', '', 'audio'], ['madi', '', 'audio'], ['dante', 'DANTE OUT', 'audio'],
    ['dante', 'ndi OUT 1', 'video'], ['sdi', '', 'video'], ['hdmi', '', 'video'],
    ['ethernet', '', 'ethernet'], ['fiber', '', 'ethernet'], ['usb', '', 'control'], ['midi', '', 'control'], ['gpio', '', 'control'], ['power', '', 'power'],
  ];
  for (const [signal, label, expectedFamily] of familyCases) {
    for (const option of CABLE_HIGHLIGHT_GROUPS[0].options) expect(matchesCable(option.highlight, port(signal, label), neutral)).toBe(option.highlight.value === expectedFamily);
  }
  expect(matchesCable(parseHighlight('category:audio'), port('dante', 'DANTE'), port('dante', 'NDI IN'))).toBe(true);
  expect(matchesCable(parseHighlight('signal:dante'), port('dante', 'NDI OUT'), neutral)).toBe(true);
  for (const source of [port('hdmi', 'SDI OUT'), port('dante', 'NDI OUT'), neutral]) expect(matchesCable(parseHighlight('signal:sdi'), source, port('sdi'))).toBe(false);
  expect(matchesCable(parseHighlight('signal:sdi'), port('sdi', 'HDMI OUT'), neutral)).toBe(true);

  const xlr = parseHighlight('connector:xlr');
  for (const label of ['XLR', 'xlr IN', 'CH 1-16 XLR', '(XLR)', 'AES/XLR', 'XLR-3']) {
    expect(matchesCable(xlr, port('digital_audio', label), neutral)).toBe(true);
    expect(matchesCable(xlr, neutral, port('digital_audio', label))).toBe(true);
  }
  for (const label of ['miniXLR', 'XLRish', 'XLR3', 'NOT_XLR', 'RCA', 'LINE IN', '']) expect(matchesCable(xlr, port('analog_audio', label, ['XLR']), neutral)).toBe(false);
  expect(matchesCable(null, neutral, neutral)).toBe(true);

  const sdi = parseHighlight('signal:sdi');
  for (const selected of [false, true]) {
    for (const hasSelection of [false, true]) {
      expect(isCableDimmed(sdi, port('sdi'), neutral, selected, hasSelection)).toBe(false);
      expect(isCableDimmed(sdi, neutral, neutral, selected, hasSelection)).toBe(true);
      expect(isCableDimmed(null, neutral, neutral, selected, hasSelection)).toBe(hasSelection && !selected);
      expect(isCableDimmed(parseHighlight('signal:unknown'), neutral, neutral, selected, hasSelection)).toBe(hasSelection && !selected);
    }
  }
});
