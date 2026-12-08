import { memo, useMemo } from 'react';
import type { KeyboardEvent } from 'react';
import { pointsToRoundedSvgPath } from './geometry';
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
  /** Drawn through components because no clear path exists: shown dashed with a warning. */
  blocked?: boolean;
  onCableDown: (edge: Edge, event: React.PointerEvent<SVGElement>) => void;
};

function CanvasEdge({ edge, sourcePort, source, target, selected, dimmed, manual, path, points, blocked, onCableDown }: Props) {
  const selectEdge = useCanvasStore(state => state.selectEdge);
  const displayPath = useMemo(() => manual ? path : pointsToRoundedSvgPath(points), [manual, path, points]);
  const selectionProps = {
    role: 'button', tabIndex: 0, 'aria-label': `Select cable ${edge.label || sourcePort.label}`, 'aria-pressed': selected, 'data-edge-id': edge.id,
    onKeyDown: (event: KeyboardEvent<SVGGElement>) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); selectEdge(edge.id, event.shiftKey || event.ctrlKey || event.metaKey); }
    },
  };
  // Never hide a cable: without geometry, draw a straight dashed placeholder.
  const shownPath = displayPath || `M${source.x},${source.y} L${target.x},${target.y}`;
  const warning = blocked || !displayPath;
  return <g className={warning ? 'edge edge-blocked' : 'edge'} opacity={dimmed ? 0.25 : undefined} {...selectionProps}>
    {warning && <title>No clear path: this cable crosses a component. Move devices apart or add bends.</title>}
    <path d={shownPath} fill="none" stroke="transparent" strokeWidth={12} vectorEffect="non-scaling-stroke" pointerEvents="stroke" onPointerDown={event => onCableDown(edge, event)} />
    <path d={shownPath} fill="none" stroke="#f8fafc" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
    <path d={shownPath} fill="none" stroke={dimmed ? '#94a3b8' : SIGNAL_TYPES[sourcePort.signalType].color} strokeOpacity={dimmed ? 1 : 0.9} strokeWidth={selected ? 3 : 2} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={warning ? '6 4' : undefined} pointerEvents="none" />
    {warning && [source, target].map((point, i) => <circle key={i} cx={point.x} cy={point.y} r={6} fill="none" stroke="#ef4444" strokeWidth={1.5} pointerEvents="none" />)}
    {edge.label && <text x={(source.x + target.x) / 2} y={(source.y + target.y) / 2 - 8} fontSize={11} fill="#0f172a" pointerEvents="none">{edge.label}</text>}
  </g>;
}

export default memo(CanvasEdge);
