import { useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { ArrowUp, ArrowDown, Ellipsis, GripVertical, Plus, X } from 'lucide-react';
import { SIGNAL_TYPES, templateSignal } from '../../nodes/NodeTypes';
import type { Node, SignalType } from '../../types/graph';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { NativeSelect } from '../ui/native-select';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { PORT_SIDES, groupCapability, transferGroup } from './portGroups';
import type { EditablePortGroup, GroupMove, Groups, PortSide } from './portGroups';
import '../../styles/port-group-editor.css';

const MIME = 'application/x-iko-port-group';
const headings = { ordinary: { input: 'Inputs', output: 'Outputs' }, patchbay: { input: 'Left', output: 'Right' }, 'ethernet-switch': { input: 'Top', output: 'Bottom' } };
// Numbered connectors normalize their group name on projection. Keep the exact
// text being edited locally so a trailing space can become a word separator.
function PortTypeInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [draft, setDraft] = useState(value), focused = useRef(false);
  useEffect(() => { if (!focused.current) setDraft(value); }, [value]);
  return <Input aria-label="Port type" maxLength={190} value={draft}
    onFocus={() => { focused.current = true; }}
    onBlur={() => { focused.current = false; setDraft(value); }}
    onChange={event => { setDraft(event.target.value); onChange(event.target.value); }} />;
}
export type GroupMoveResult = string | { index: number } | undefined;
type Props = {
  groups: Groups<EditablePortGroup>;
  layout?: Node['layout'];
  compact?: boolean;
  onMove: (move: GroupMove) => GroupMoveResult;
  onPatch: (side: PortSide, index: number, patch: Partial<EditablePortGroup>) => void;
  onAdd: (side: PortSide) => void;
  onRemove: (side: PortSide, index: number) => void;
};

export default function PortGroupEditor({ groups, layout, compact = false, onMove, onPatch, onAdd, onRemove }: Props) {
  const labels = headings[layout ?? 'ordinary'];
  const root = useRef<HTMLDivElement>(null);
  const active = useRef<{ token: string; from: GroupMove['from']; group: EditablePortGroup } | null>(null);
  const [target, setTarget] = useState<GroupMove['to'] | null>(null), [message, setMessage] = useState('');
  const [actions, setActions] = useState<{ from: GroupMove['from']; group: EditablePortGroup } | null>(null);
  const skipReturnFocus = useRef(false);
  const currentGroups = useRef(groups);
  currentGroups.current = groups;
  const closeActions = () => { skipReturnFocus.current = true; setActions(null); };
  const runAction = (action: (from: GroupMove['from']) => void) => {
    const captured = actions;
    closeActions();
    if (!captured || groups[captured.from.side][captured.from.index] !== captured.group) return;
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-port-side="${captured.from.side}"] [data-port-group="${captured.from.index}"] [data-port-control="grip"]`)?.focus());
    action(captured.from);
  };
  useEffect(() => {
    if (actions && groups[actions.from.side][actions.from.index] !== actions.group) setActions(null);
  }, [groups, actions]);
  const clear = () => { active.current = null; setTarget(null); };
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => { if (event.key === 'Escape') clear(); };
    window.addEventListener('keydown', cancel); window.addEventListener('blur', clear);
    return () => { active.current = null; window.removeEventListener('keydown', cancel); window.removeEventListener('blur', clear); };
  }, []);
  const move = (operation: GroupMove, focus?: 'grip') => {
    if (transferGroup(groups, operation) === groups) { setMessage('Group position unchanged.'); clear(); return; }
    const result = onMove(operation);
    const error = typeof result === 'string' ? result : undefined;
    setMessage(error ?? `Group moved to ${labels[operation.to.side]}.`);
    clear();
    if (error) { requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-port-side="${operation.from.side}"] [data-port-group="${operation.from.index}"] [data-port-control="grip"]`)?.focus()); return; }
    if (!focus) return;
    const index = typeof result === 'object' ? result.index : operation.to.boundary - (operation.from.side === operation.to.side && operation.from.index < operation.to.boundary ? 1 : 0);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-port-side="${operation.to.side}"] [data-port-group="${index}"] [data-port-control="${focus}"]`)?.focus());
  };
  const validDrag = (event: DragEvent) => {
    const drag = active.current;
    return drag && event.dataTransfer.types.includes(MIME) && groups[drag.from.side][drag.from.index] === drag.group ? drag : null;
  };
  const destination = (event: DragEvent<HTMLElement>, side: PortSide): GroupMove['to'] => {
    const card = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-port-group]') : null;
    const rect = card?.getBoundingClientRect();
    const boundary = card && rect ? Number(card.dataset.portGroup) + (event.clientY >= rect.top + rect.height / 2 ? 1 : 0)
      : event.target instanceof Element && event.target.closest('header') ? 0 : groups[side].length;
    return { side, boundary };
  };
  return <div className="port-group-editor" ref={root} onDragEnd={clear}>
    <p className={compact ? 'sr-only' : 'port-group-help'}>{layout === 'ethernet-switch' ? 'Ethernet connectors share one rail; choose its edge with Ethernet ports above. Drag other groups between columns to move physical faces.' : layout ? 'Drag between columns to move physical faces. Ethernet connectors always appear on the bottom.' : 'Drag between columns to change input/output direction. Ethernet connectors always appear on the bottom.'}</p>
    <div className="port-group-columns">{PORT_SIDES.map(side => <section className={`group-editor${target?.side === side ? ' port-group-target' : ''}`} data-port-side={side} key={side}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as globalThis.Node | null)) setTarget(null); }}
      onDragOver={event => { if (!validDrag(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setTarget(destination(event, side)); }}
      onDrop={event => {
        const drag = validDrag(event), to = destination(event, side);
        if (drag && event.dataTransfer.getData(MIME) === drag.token) { event.preventDefault(); move({ from: drag.from, to }, 'grip'); }
        else { if (active.current) setMessage('This drag is no longer valid. Try moving the group again.'); clear(); }
      }}>
      <header><h3>{labels[side]} <small aria-hidden="true">{groups[side].reduce((sum, group) => sum + group.amount, 0)} ports</small></h3><Button variant="ghost" size="icon-sm" aria-label={`Add ${side} group`} title={`Add ${side} group`} onClick={() => onAdd(side)}><Plus /></Button></header>
      {!groups[side].length && <p className="port-group-empty">Drop a group here or add one.</p>}
      {compact && groups[side].length > 0 && <div className="port-group-column-labels" aria-hidden="true"><span>Port type</span><span>Qty</span></div>}
      {groups[side].map((group, index) => <div className={`port-group-card${target?.side === side && target.boundary === index ? ' insert-before' : ''}${target?.side === side && target.boundary === index + 1 && index === groups[side].length - 1 ? ' insert-after' : ''}`} data-port-group={index} key={index}>
        <div className="port-group-primary">
          <Button variant="ghost" size="icon-sm" className="port-group-grip" data-port-control="grip" draggable aria-label={`Move ${group.type} group`} title="Drag to move; Up/Down to reorder"
            onDragStart={event => { if (actions) closeActions(); const token = crypto.randomUUID(); active.current = { token, from: { side, index }, group }; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData(MIME, token); }}
            onKeyDown={event => {
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
              event.preventDefault();
              if (event.key === 'ArrowUp' && index > 0) move({ from: { side, index }, to: { side, boundary: index - 1 } }, 'grip');
              else if (event.key === 'ArrowDown' && index < groups[side].length - 1) move({ from: { side, index }, to: { side, boundary: index + 2 } }, 'grip');
              else setMessage('This group is already at the end of the section.');
            }}><GripVertical /></Button>
          <label><span className={compact ? 'sr-only' : undefined}>Port type</span><PortTypeInput value={group.type} onChange={type => onPatch(side, index, { type })} /></label>
          <label className="port-group-amount"><span className={compact ? 'sr-only' : undefined}>Port amount</span><Input aria-label="Port amount" type="number" min="0" value={group.amount} onChange={event => onPatch(side, index, { amount: Math.max(0, Number(event.target.value)) })} /></label>
          <Popover open={actions?.from.side === side && actions.from.index === index && actions.group === group} onOpenChange={open => setActions(open ? { from: { side, index }, group } : null)}>
            <PopoverTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Actions for ${group.type} group`} title="Group actions"><Ellipsis /></Button></PopoverTrigger>
            {actions?.group === group && <PopoverContent className="port-group-actions-menu" aria-label="Group actions" align="end"
              onEscapeKeyDown={event => event.stopPropagation()}
              onCloseAutoFocus={event => {
                const stale = currentGroups.current[side][index] !== group;
                if (skipReturnFocus.current || stale) {
                  event.preventDefault();
                  if (stale && !skipReturnFocus.current) root.current?.querySelector<HTMLElement>(`[data-port-side="${side}"] header button`)?.focus();
                }
                skipReturnFocus.current = false;
              }}>
              <Button variant="ghost" size="sm" aria-label={`Move ${group.type} group up`} disabled={index === 0} onClick={() => runAction(from => move({ from, to: { side, boundary: index - 1 } }, 'grip'))}><ArrowUp />Move up</Button>
              <Button variant="ghost" size="sm" aria-label={`Move ${group.type} group down`} disabled={index === groups[side].length - 1} onClick={() => runAction(from => move({ from, to: { side, boundary: index + 2 } }, 'grip'))}><ArrowDown />Move down</Button>
              <Button variant="ghost" size="sm" aria-label={`Move ${group.type} group to ${labels[side === 'input' ? 'output' : 'input']}`} disabled={layout === 'ethernet-switch' && group.signalType === 'ethernet'} onClick={() => runAction(from => { const destination = side === 'input' ? 'output' : 'input'; move({ from, to: { side: destination, boundary: groups[destination].length } }, 'grip'); })}>Move to {labels[side === 'input' ? 'output' : 'input']}</Button>
              <Button variant="ghost" size="sm" aria-label="Remove group" onClick={() => runAction(from => {
                onRemove(from.side, from.index);
                const neighbor = Math.min(from.index, groups[from.side].length - 2);
                requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-port-side="${from.side}"] ${neighbor < 0 ? 'header button' : `[data-port-group="${neighbor}"] [data-port-control="grip"]`}`)?.focus());
              })}><X />Remove group</Button>
            </PopoverContent>}
          </Popover>
        </div>
        <div className="port-group-secondary">
          <label><span className={compact ? 'sr-only' : undefined}>Signal type</span><NativeSelect aria-label="Signal type" value={group.signalType ?? templateSignal(group.type)} onChange={event => onPatch(side, index, { signalType: event.target.value as SignalType })}>{Object.entries(SIGNAL_TYPES).map(([id, signal]) => <option key={id} value={id}>{signal.label}</option>)}</NativeSelect></label>
          <label className="port-group-bidirectional" title="Accepts signals in either direction. Use for patch sockets."><input type="checkbox" aria-label={`Bidirectional ${group.type} group`} checked={group.side === 'bidirectional'} onChange={event => onPatch(side, index, groupCapability(event.target.checked, side, layout))} /><span>Bidirectional</span></label>
        </div>
      </div>)}
    </section>)}</div>
    <p className="port-group-status" role="status" aria-live="polite">{message}</p>
  </div>;
}
