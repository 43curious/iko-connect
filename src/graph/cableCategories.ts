import type { Port, SignalType } from '../types/graph';

export const CABLE_CATEGORIES = ['audio', 'video', 'ethernet', 'control', 'power'] as const;
export type CableCategory = typeof CABLE_CATEGORIES[number];
export const CABLE_CATEGORY_SPACING = 24;
const categories: Record<SignalType, CableCategory> = {
  analog_audio: 'audio', digital_audio: 'audio', madi: 'audio', dante: 'audio',
  sdi: 'video', hdmi: 'video', ethernet: 'ethernet', fiber: 'ethernet',
  usb: 'control', midi: 'control', gpio: 'control', power: 'power',
};

// Existing NDI presets use the Dante signal type; their labels distinguish video.
export const cableCategory = (port: Pick<Port, 'signalType' | 'label'>): CableCategory =>
  port.signalType === 'dante' && /\bNDI\b/i.test(port.label) ? 'video' : categories[port.signalType];

export const cableLaneSpacing = (a: { category?: CableCategory }, b: { category?: CableCategory }, spacing: number) =>
  a.category && b.category && a.category !== b.category ? Math.max(spacing, CABLE_CATEGORY_SPACING) : spacing;
