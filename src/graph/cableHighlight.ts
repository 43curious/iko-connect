import { SIGNAL_TYPES } from '../nodes/NodeTypes';
import type { Port, SignalType } from '../types/graph';
import { CABLE_CATEGORIES, cableCategory } from './cableCategories';
import type { CableCategory } from './cableCategories';

export type CableHighlight =
  | { kind: 'category'; value: CableCategory }
  | { kind: 'signal'; value: SignalType }
  | { kind: 'connector'; value: 'xlr' }
  | null;

type CableHighlightOption = { id: string; label: string; highlight: Exclude<CableHighlight, null> };

export const CABLE_HIGHLIGHT_GROUPS: {
  label: 'Families' | 'Signals' | 'Connectors';
  options: CableHighlightOption[];
}[] = [
  { label: 'Families', options: CABLE_CATEGORIES.map<CableHighlightOption>(value => ({
    id: `category:${value}`, label: value[0].toUpperCase() + value.slice(1), highlight: { kind: 'category', value },
  })) },
  { label: 'Signals', options: (Object.keys(SIGNAL_TYPES) as SignalType[]).map<CableHighlightOption>(value => ({
    id: `signal:${value}`, label: value === 'dante' ? 'Dante / NDI' : SIGNAL_TYPES[value].label, highlight: { kind: 'signal', value },
  })) },
  { label: 'Connectors', options: [
    { id: 'connector:xlr', label: 'XLR', highlight: { kind: 'connector', value: 'xlr' } },
  ] },
];

export const parseHighlight = (value: string): CableHighlight =>
  CABLE_HIGHLIGHT_GROUPS.flatMap(group => group.options).find(option => option.id === value)?.highlight ?? null;

export const matchesCable = (highlight: CableHighlight, source: Port, target: Port): boolean => {
  if (highlight === null) return true;
  if (highlight.kind === 'category') return cableCategory(source) === highlight.value;
  if (highlight.kind === 'signal') return source.signalType === highlight.value;
  // ponytail: XLR is label-only; upgrade to explicit connector metadata.
  return /\bXLR\b/i.test(source.label) || /\bXLR\b/i.test(target.label);
};

export const isCableDimmed = (highlight: CableHighlight, source: Port, target: Port, selected: boolean, hasSelection: boolean): boolean =>
  highlight !== null ? !matchesCable(highlight, source, target) : hasSelection && !selected;
