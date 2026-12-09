import type { ReactNode } from 'react';
import { ArrowLeft, Check, CloudOff, FileDown, LoaderCircle, Maximize2, Minus, Plus, Printer, Redo2, Undo2, X } from 'lucide-react';
import type { CableHighlight } from '../../graph/cableHighlight';
import { parseHighlight } from '../../graph/cableHighlight';
import type { CableEnd } from '../../graph/connections';
import { SIGNAL_TYPES } from '../../nodes/NodeTypes';
import type { SaveNotice } from '../../store/revisionSaver';
import { Button, buttonVariants } from '../ui/button';
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from '../ui/native-select';
import { Switch } from '../ui/switch';
import type { PlacedEdge } from './cableReconnect';

const Brand = ({ href }: { href: string }) => <a className="ui-brand" href={href}><span className="ui-mark" aria-hidden="true"><i /><i /><i /></span><span>Iko Connect</span></a>;
const Count = ({ devices, cables }: { devices: number; cables: number }) => <span className="diagram-count">{devices} devices · {cables} cables</span>;

/** Header of a published, read-only view, with its downloads. */
export function ViewBar({ title, devices, cables, onExport }: { title: string; devices: number; cables: number; onExport: (format: 'svg' | 'pdf') => void }) {
  return <header className="project-bar"><Brand href="/" /><span className="editor-header-divider" aria-hidden="true" /><b>{title}</b><Count devices={devices} cables={cables} />
    <div className="view-export">
      <Button variant="ghost" size="sm" aria-label="Download SVG" title="Download the whole diagram as SVG" onClick={() => onExport('svg')}><FileDown /><span>SVG</span></Button>
      <Button variant="ghost" size="sm" aria-label="Print or save as PDF" title="Print the whole diagram, or save it as PDF" onClick={() => onExport('pdf')}><Printer /><span>PDF</span></Button>
    </div>
  </header>;
}

const SAVE_LABELS = { saved: ['Project saved', 'Saved'], saving: ['Saving project', 'Saving…'], conflict: ['Save conflict', 'Save conflict'] } as Record<string, [string, string]>;

/** Header of a cloud project: save state, size and undo/redo. */
export function ProjectBar({ title, saveState, devices, cables, history }: {
  title: string; saveState: SaveNotice['state']; devices: number; cables: number; history?: { undo: () => void; redo: () => void };
}) {
  const [label, text] = SAVE_LABELS[saveState] ?? ['Project not saved', 'Not saved'];
  return <header className="project-bar">
    <a className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })} href="/app/" aria-label={`Back to projects from ${title}`} title="Back to projects"><ArrowLeft /></a>
    <Brand href="/app/" /><span className="editor-header-divider" aria-hidden="true" /><b>{title}</b>
    <span className={`save-status ${saveState}`} role="status" aria-label={label} title={saveState === 'conflict' ? 'Conflict — reload or save a copy' : undefined}>{saveState === 'saved' ? <Check /> : saveState === 'saving' ? <LoaderCircle /> : <CloudOff />}<span>{text}</span></span>
    <Count devices={devices} cables={cables} />
    {history && <div className="history-controls"><Button variant="ghost" size="icon-sm" aria-label="Undo" title="Undo (⌘/Ctrl Z)" onClick={history.undo}><Undo2 /></Button><Button variant="ghost" size="icon-sm" aria-label="Redo" title="Redo (⇧⌘/Ctrl Z)" onClick={history.redo}><Redo2 /></Button></div>}
  </header>;
}

/** Ways out when a cloud project cannot save: retry, copy, download, sign in or reload. */
export function SaveRecovery({ notice, projectId, copyNotice, onRetry, onCopy, onDownload, onReload }: {
  notice: SaveNotice; projectId: string; copyNotice: string; onRetry: () => void; onCopy: () => void; onDownload: () => void; onReload: () => void;
}) {
  const state = notice.state;
  if (!['offline', 'conflict', 'expired', 'error'].includes(state) && !notice.localUnavailable) return null;
  const message = state === 'conflict' ? 'Another tab saved a newer version. Your changes are kept separately.'
    : state === 'expired' ? 'Your session expired. Sign in again to continue saving.'
    : state === 'error' ? 'The server could not accept this project. Download a copy of your changes.'
    : 'Changes are not saved to the server yet.';
  return <aside className="save-recovery" aria-label="Save recovery">
    <span>{message}{notice.localUnavailable ? ' Browser draft storage is unavailable; download a copy before leaving.' : ''}</span>
    <Button size="sm" variant="outline" disabled={['conflict', 'expired', 'error'].includes(state)} onClick={onRetry}>Retry save</Button>
    <Button size="sm" variant="outline" onClick={onCopy}>Save a copy</Button>
    <Button size="sm" variant="outline" onClick={onDownload}>Download changes</Button>
    {state === 'expired' && <a href={`/login/?next=${encodeURIComponent(`/app/${projectId}/`)}`}>Sign in again</a>}
    <Button size="sm" variant="ghost" onClick={onReload}>Reload server version</Button>
    {copyNotice && <span role="status">{copyNotice}</span>}
  </aside>;
}

type HighlightGroup = { label: string; options: { id: string; label: string; highlight: CableHighlight; count: number }[] };

/** Zoom, fit, the routing mode and the cable highlight filter. */
export function CanvasControls({ zoom, zoomBy, fit, automaticRouting, onRoutingChange, highlightGroups, highlight, cableCount, onHighlight }: {
  zoom: number; zoomBy: (factor: number) => void; fit: () => void; automaticRouting: boolean; onRoutingChange?: (automatic: boolean) => void;
  highlightGroups: HighlightGroup[]; highlight: CableHighlight; cableCount: number; onHighlight: (highlight: CableHighlight) => void;
}) {
  const option = highlightGroups.flatMap(group => group.options).find(option => option.highlight === highlight);
  return <div className="zoom-controls" aria-label="Canvas controls">
    <Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => zoomBy(1.2)}><Plus /></Button>
    <Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.2)}><Minus /></Button>
    <Button variant="ghost" size="sm" onClick={fit} title="Fit entire diagram (Shift+Z)" aria-keyshortcuts="Shift+Z"><Maximize2 />Fit</Button>
    <Button variant="ghost" size="sm" className="zoom-level" aria-label={`Zoom ${Math.round(zoom * 100)}%. Reset to 100%`} title="Reset to 100%" onClick={() => zoomBy(1 / zoom)}>{Math.round(zoom * 100)}%</Button>
    {onRoutingChange && <div className="routing-toggle" title="Off: draw manual bends without obstacle avoidance or automatic detours"><Switch id="automatic-routing" aria-label="Automatic routing" checked={automaticRouting} onCheckedChange={onRoutingChange} /><label htmlFor="automatic-routing">Automatic routing</label></div>}
    <NativeSelect size="sm" className="cable-highlight-select" aria-label="Highlight cable type" title={option ? `${option.label}: ${option.count} matching cables` : `All ${cableCount} cables`} value={option?.id ?? ''} onChange={event => onHighlight(parseHighlight(event.currentTarget.value))}>
      <NativeSelectOption value="">All cables · {cableCount}</NativeSelectOption>
      {highlightGroups.map(group => <NativeSelectOptGroup key={group.label} label={group.label}>{group.options.map(option => <NativeSelectOption key={option.id} value={option.id}>{option.label} · {option.count}</NativeSelectOption>)}</NativeSelectOptGroup>)}
    </NativeSelect>
  </div>;
}

/** Several cables selected: reconnect all their sources or targets at once. */
export function CableSelectionPanel({ count, onClear, onReconnect }: { count: number; onClear: () => void; onReconnect: (end: CableEnd) => void }) {
  return <aside className="connection-info" aria-label="Selected cables">
    <header><b>{count} cables selected</b><Button variant="ghost" size="icon-sm" aria-label="Clear cable selection" onClick={onClear}><X /></Button></header>
    <p className="cable-batch-hint">Drag a cable or its endpoint to reconnect the whole selection. Ports are assigned in order; manual bends stay fixed.</p>
    <div className="route-editor-actions"><Button variant="outline" size="sm" onClick={() => onReconnect('source')}>Reconnect sources</Button><Button variant="outline" size="sm" onClick={() => onReconnect('target')}>Reconnect targets</Button></div>
  </aside>;
}

/** One cable selected: where it runs, fan-out warnings and, when editable, its route editor. */
export function ConnectionPanel({ cable, feeds, onClose, children }: { cable: PlacedEdge; feeds?: number; onClose: () => void; children?: ReactNode }) {
  return <aside className="connection-info" aria-label="Selected cable connection">
    <header><div><b>Connection</b><span>{SIGNAL_TYPES[cable.sourcePort.signalType].label}</span></div><Button variant="ghost" size="icon-sm" aria-label="Close connection details" title="Close" onClick={onClose}><X /></Button></header>
    <div className="connection-route">
      <section><small>From</small><strong>{cable.sourceNode.label}</strong><span>{cable.sourcePort.label}</span></section>
      <span className="connection-arrow" aria-hidden="true">→</span>
      <section><small>To</small><strong>{cable.targetNode.label}</strong><span>{cable.targetPort.label}</span></section>
    </div>
    {feeds ? <p className="route-editor-warning fan-out-note" role="note">{cable.sourceNode.label} {cable.sourcePort.label} feeds {feeds} cables. Most signals need a splitter or distribution amplifier for that.</p> : null}
    {children}
  </aside>;
}
