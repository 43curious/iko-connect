import { memo, useMemo } from 'react';
import type { KeyboardEvent } from 'react';
import { cableLabelAnchor, pointsToCableSvgPath } from './geometry';
import { SIGNAL_TYPES } from '../../nodes/NodeTypes';
import { useCanvasStore } from '../../store/canvasStore';
import type { Edge, Port, XY } from '../../types/graph';

type Props = {
  edge: Edge;
  sourcePort: Port;
  source: XY;
  target: XY;
  selected: boolean;
  dimmed?: boolean;
  manual?: boolean;
  path?: string;
  points: XY[];
  /** Crossing points where this cable's horizontal runs hop over another cable. */
  hops?: readonly XY[];
  /** Drawn through components because no clear path exists: shown dashed with a warning. */
  blocked?: boolean;
  /** Large diagram at low zoom: one path per cable, no hops or labels. */
  overview?: boolean;
  onCableDown: (edge: Edge, event: React.PointerEvent<SVGElement>) => void;
};

const NO_HOPS: readonly XY[] = [];

function CanvasEdge({ edge, sourcePort, source, target, selected, dimmed, manual, path, points, hops = NO_HOPS, blocked, overview = false, onCableDown }: Props) {
  const selectEdge = useCanvasStore(state => state.selectEdge);
  const displayPath = useMemo(() => manual ? path : pointsToCableSvgPath(points, overview ? NO_HOPS : hops), [manual, path, points, hops, overview]);
  const label = useMemo(() => {
    if (!edge.label || overview) return undefined;
    const anchor = cableLabelAnchor(points.length > 1 ? points : [source, target]);
    return anchor && { ...anchor.point, horizontal: anchor.horizontal };
  }, [edge.label, overview, points, source, target]);
  const selectionProps = {
    role: 'button', tabIndex: 0, 'aria-label': `Select cable ${edge.label || sourcePort.label}`, 'aria-pressed': selected, 'data-edge-id': edge.id,
    onKeyDown: (event: KeyboardEvent<SVGElement>) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); selectEdge(edge.id, event.shiftKey || event.ctrlKey || event.metaKey); }
    },
  };
  // Never hide a cable: without geometry, draw a straight dashed placeholder.
  const shownPath = displayPath || `M${source.x},${source.y} L${target.x},${target.y}`;
  const warning = blocked || !displayPath;
  // Overview: a single interactive path, no wrapper group.
  if (overview) return <path className={warning ? 'edge edge-blocked edge-stroke' : 'edge edge-stroke'} {...selectionProps} d={shownPath} fill="none" stroke={dimmed ? '#94a3b8' : SIGNAL_TYPES[sourcePort.signalType].color} strokeOpacity={dimmed ? 0.25 : 0.9} strokeWidth={2} strokeDasharray={warning ? '6 4' : undefined} pointerEvents="stroke" onPointerDown={event => onCableDown(edge, event)} />;
  // Two paths per cable: a wide transparent hit target and the visible
  // stroke. Crossings hop instead of relying on a halo to separate cables.
  return <g className={warning ? 'edge edge-blocked' : 'edge'} opacity={dimmed ? 0.25 : undefined} {...selectionProps}>
    {warning && <title>No clear path: this cable crosses a component. Move devices apart or add bends.</title>}
    <path className="edge-hit" d={shownPath} fill="none" stroke="transparent" strokeWidth={12} vectorEffect="non-scaling-stroke" pointerEvents="stroke" onPointerDown={event => onCableDown(edge, event)} />
    <path className="edge-stroke" d={shownPath} fill="none" stroke={dimmed ? '#94a3b8' : SIGNAL_TYPES[sourcePort.signalType].color} strokeOpacity={dimmed ? 1 : 0.9} strokeWidth={selected ? 3 : 2} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={warning ? '6 4' : undefined} pointerEvents="none" />
    {warning && [source, target].map((point, i) => <circle key={i} cx={point.x} cy={point.y} r={6} fill="none" stroke="#ef4444" strokeWidth={1.5} pointerEvents="none" />)}
    {label && <text className="edge-label" x={label.x} y={label.horizontal ? label.y - 6 : label.y} dx={label.horizontal ? 0 : 6} textAnchor={label.horizontal ? 'middle' : 'start'} dominantBaseline={label.horizontal ? 'auto' : 'middle'} fontSize={11} fill="#0f172a" paintOrder="stroke" stroke="#fafafa" strokeWidth={3} strokeLinejoin="round" pointerEvents="none">{edge.label}</text>}
  </g>;
}

export default memo(CanvasEdge);
