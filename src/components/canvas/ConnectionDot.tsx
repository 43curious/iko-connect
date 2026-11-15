import { SIGNAL_TYPES } from '../../nodes/NodeTypes';
import type { Port } from '../../types/graph';

type Props = {
  port: Port;
  x: number;
  y: number;
  connectionState?: 'active' | 'compatible' | 'incompatible';
  touchTarget?: boolean;
  onPointerDown?: (port: Port, e: React.PointerEvent<SVGCircleElement>) => void;
  onPointerUp?: (port: Port, e: React.PointerEvent<SVGCircleElement>) => void;
  onClick?: (port: Port) => void;
};

export default function ConnectionDot({ port, x, y, connectionState, touchTarget, onPointerDown, onPointerUp, onClick }: Props) {
  const activate = () => onClick?.(port);
  const handlers = {
    onPointerDown: (event: React.PointerEvent<SVGCircleElement>) => onPointerDown?.(port, event),
    onPointerUp: (event: React.PointerEvent<SVGCircleElement>) => onPointerUp?.(port, event),
    onClick: (event: React.MouseEvent<SVGCircleElement>) => { event.stopPropagation(); activate(); },
  };
  return <>{touchTarget && <circle className="connection-hit-target" data-port-id={port.id} cx={x} cy={y} r={12} fill="transparent" aria-hidden="true" {...handlers} />}
    <circle className={`connection-dot ${connectionState ?? ''}`} data-port-id={port.id} data-side={port.side} cx={x} cy={y} r={4} fill={SIGNAL_TYPES[port.signalType].color} stroke="#fff" strokeWidth={1.5} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined} aria-label={onClick ? `${port.label} ${port.side} connection` : undefined} {...handlers} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); activate(); } }} />
  </>;
}
