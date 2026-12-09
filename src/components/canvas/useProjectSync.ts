import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { useCanvasStore } from '../../store/canvasStore';
import { canvasDataFromState } from '../../store/canvasDocument';
import type { CanvasData } from '../../store/canvasDocument';
import { readLocalViewport, writeLocalViewport } from '../../store/localViewport';
import { clearCloudDraft, readCloudDraft, writeCloudDraft } from '../../store/cloudDraft';
import { createRevisionSaver } from '../../store/revisionSaver';
import type { SaveNotice } from '../../store/revisionSaver';
import { listenForAccountDeletion } from '../../store/accountLifecycle';
import { reportClientEvent } from '../../store/clientEvents';
import type { PublishedRoute } from '../../server/projectShares';

export type CloudProject = { id: string; title: string; document: CanvasData; revision: number; csrfToken: string; disableCulling?: boolean };
export type ProjectView = { title: string; document: CanvasData; automaticRouting: boolean; routes?: PublishedRoute[]; publishedAt?: number | null };
export type ProjectSaver = ReturnType<typeof createRevisionSaver<CanvasData>>;

/**
 * Loads the diagram (a cloud project, a published view, or the browser's own
 * copy) into the store and keeps it saved: cloud projects through the
 * revision saver with a local draft, local diagrams to storage.
 */
export function useProjectSync({ project, view, readOnlyRef, onViewLoaded }: {
  project?: CloudProject; view?: ProjectView; readOnlyRef: RefObject<boolean>; onViewLoaded: () => void;
}) {
  const [saveNotice, setSaveNotice] = useState<SaveNotice>({ state: 'saved', localUnavailable: false });
  const [copyNotice, setCopyNotice] = useState('');
  const projectSaver = useRef<ProjectSaver | null>(null);
  const discardDraft = useRef(false);
  const viewLoaded = useRef(onViewLoaded); viewLoaded.current = onViewLoaded;

  useEffect(() => {
    if (!project) return;
    const accountId = document.querySelector<HTMLMetaElement>('meta[name="iko-account"]')?.content;
    if (accountId) return listenForAccountDeletion(accountId, () => { discardDraft.current = true; projectSaver.current?.dispose(); });
  }, [project]);

  useEffect(() => {
    const store = useCanvasStore.getState();
    if (view) {
      // Older documents carry no routing mode: use the one chosen for the link.
      store.loadShared({ ...view.document, routing: view.document.routing ?? (view.automaticRouting ? 'automatic' : 'manual') });
      // Shared links open fitted to the screen (phones included), not at the
      // owner's last pan/zoom.
      const frame = requestAnimationFrame(() => requestAnimationFrame(() => viewLoaded.current()));
      return () => cancelAnimationFrame(frame);
    }
    let blocked = false, recovered = false, revision = project?.revision ?? 0;
    if (project) {
      store.loadShared(project.document);
      const draft = readCloudDraft(project.id);
      if (draft && JSON.stringify(draft.document) !== JSON.stringify(project.document)) {
        const conflict = draft.revision !== project.revision;
        if (window.confirm(conflict
          ? 'A local unsaved draft conflicts with the server. Recover it to save a copy? It will not overwrite the server.'
          : 'Recover unsaved local changes for this project?')) {
          store.loadShared(draft.document);
          recovered = true; blocked = conflict; revision = draft.revision;
        } else clearCloudDraft(project.id);
      } else if (draft) clearCloudDraft(project.id);
      const viewport = readLocalViewport(project.id);
      if (viewport) store.setViewport(viewport);
    } else store.loadFromStorage();
    const saver = project ? createRevisionSaver({
      revision, initialState: blocked ? 'conflict' : 'saved',
      // The viewport is per person (kept locally); the server copy stays fixed
      // so panning never creates revisions, drafts or conflicts.
      getDocument: () => ({ ...canvasDataFromState(useCanvasStore.getState()), viewport: project.document.viewport }),
      writeDraft: (rev, document) => { const okay = writeCloudDraft(project.id, rev, document); if (!okay) reportClientEvent('draft_failure', project.csrfToken); return okay; },
      clearDraft: () => clearCloudDraft(project.id),
      onNotice: setSaveNotice,
      save: async (document, rev) => {
        const body = JSON.stringify({ document, revision: rev });
        const response = await fetch(`/api/projects/${project.id}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': project.csrfToken },
          body, keepalive: new Blob([body]).size < 60_000, signal: AbortSignal.timeout(15_000),
        });
        const result = await response.json().catch(() => ({})) as { revision?: number };
        return { status: response.status, revision: result.revision };
      },
    }) : null;
    projectSaver.current = saver;
    if (blocked) setSaveNotice({ state: 'conflict', localUnavailable: false });
    let previous = useCanvasStore.getState(), saveTimer = 0, viewportTimer = 0, activeDirty = false;
    const localSave = () => { if (saveTimer) clearTimeout(saveTimer); saveTimer = window.setTimeout(() => store.saveToStorage(), 250); };
    const viewportSave = () => {
      if (!project) return localSave();
      if (viewportTimer) clearTimeout(viewportTimer);
      viewportTimer = window.setTimeout(() => writeLocalViewport(project.id, useCanvasStore.getState().viewport), 250);
    };
    const unsubscribe = useCanvasStore.subscribe(next => {
      const changed = next.nodes !== previous.nodes || next.edges !== previous.edges || next.spaces !== previous.spaces || next.vlans !== previous.vlans || next.routing !== previous.routing;
      const committed = (!!previous.transaction && !next.transaction) || (!!previous.draggingNodeId && !next.draggingNodeId);
      if (!readOnlyRef.current) {
        if (next.transaction || next.draggingNodeId) { activeDirty ||= changed; if (changed) saver?.editing(); }
        else if (changed || committed && activeDirty) {
          if (saver) saver.changed(true); else localSave();
          activeDirty = false;
        }
        if (next.viewport !== previous.viewport) viewportSave();
      }
      previous = next;
    });
    const checkpoint = () => {
      if (readOnlyRef.current || discardDraft.current) return;
      if (saver) {
        if (activeDirty) saver.changed();
        saver.checkpoint(); void saver.flush();
      } else store.saveToStorage();
    };
    const hidden = () => { if (document.visibilityState === 'hidden') checkpoint(); };
    const online = () => saver?.retry();
    if (recovered) saver?.changed();
    if (!project) localSave();
    window.addEventListener('online', online); window.addEventListener('pagehide', checkpoint);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      unsubscribe(); if (activeDirty) saver?.changed(); saver?.checkpoint(); saver?.dispose(); projectSaver.current = null;
      if (saveTimer) clearTimeout(saveTimer);
      if (viewportTimer) { clearTimeout(viewportTimer); if (project) writeLocalViewport(project.id, useCanvasStore.getState().viewport); }
      window.removeEventListener('pagehide', checkpoint); window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [project, view, readOnlyRef]);

  /** Stops saving this tab and forgets its draft, before leaving the page. */
  const abandon = () => {
    discardDraft.current = true; projectSaver.current?.dispose();
    if (project) clearCloudDraft(project.id);
  };
  const saveProjectCopy = async () => {
    if (!project) return;
    const snapshot = canvasDataFromState(useCanvasStore.getState());
    setCopyNotice('Saving a copy…');
    try {
      const response = await fetch('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': project.csrfToken }, body: JSON.stringify({ title: `${project.title} (copy)`, document: snapshot }) });
      const result = await response.json() as { id?: string };
      if (!response.ok || !result.id) throw new Error('copy');
      const latest = useCanvasStore.getState();
      if (snapshot.nodes === latest.nodes && snapshot.edges === latest.edges && snapshot.spaces === latest.spaces && snapshot.vlans === latest.vlans && snapshot.viewport === latest.viewport) {
        abandon(); window.location.assign(`/app/${result.id}/`);
      } else setCopyNotice('Copy saved. Newer edits remain here; save another copy to include them.');
    } catch { setCopyNotice('Could not save a copy. Download your changes or sign in again.'); }
  };
  const downloadDraft = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ type: 'iko-connect', version: 1, readOnly: false, canvas: canvasDataFromState(useCanvasStore.getState()) }, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'iko-connect-unsaved.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const reloadServerVersion = () => {
    if (!window.confirm('Reload the server version and discard these local edits? Download a copy first if you need them.')) return;
    abandon(); window.location.reload();
  };

  return { saveNotice, copyNotice, projectSaver, saveProjectCopy, downloadDraft, reloadServerVersion };
}
