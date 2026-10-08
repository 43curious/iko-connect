export type SaveState = 'saved' | 'saving' | 'offline' | 'conflict' | 'expired' | 'error';
export type SaveNotice = { state: SaveState; localUnavailable: boolean };
export type SaveResponse = { status: number; revision?: number };
type Options<T> = {
  revision: number;
  getDocument: () => T;
  save: (document: T, revision: number) => Promise<SaveResponse>;
  writeDraft: (revision: number, document: T) => boolean;
  clearDraft: () => void;
  onNotice: (notice: SaveNotice) => void;
  onRevision?: (revision: number) => void;
  debounceMs?: number;
  initialState?: SaveState;
};

/** One active write, latest pending document, bounded retries, and CAS conflicts. */
export function createRevisionSaver<T>(options: Options<T>) {
  let revision = options.revision, generation = 0, dirty = false, saving = false, editing = false;
  let disposed = false, blocked = ['conflict', 'expired', 'error'].includes(options.initialState ?? ''), retries = 0, localUnavailable = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastState: SaveState = options.initialState ?? 'saved';
  const notify = (state: SaveState) => { lastState = state; if (!disposed) options.onNotice({ state, localUnavailable }); };
  const clearTimer = () => { if (timer) clearTimeout(timer); timer = undefined; };
  const checkpoint = () => {
    if (!dirty || disposed) return;
    localUnavailable = !options.writeDraft(revision, options.getDocument());
    notify(lastState);
  };
  const flush = async (): Promise<void> => {
    clearTimer();
    if (disposed || blocked || saving || editing || !dirty) return;
    saving = true;
    const captured = generation, document = options.getDocument();
    checkpoint(); notify('saving');
    let transient = false;
    try {
      const result = await options.save(document, revision);
      if (disposed) return;
      if (result.status === 409) { blocked = true; notify('conflict'); }
      else if (result.status === 401 || result.status === 403) { blocked = true; notify('expired'); }
      else if (result.status >= 200 && result.status < 300 && Number.isSafeInteger(result.revision) && result.revision! > revision) {
        revision = result.revision!; retries = 0; options.onRevision?.(revision);
        if (captured === generation) { dirty = false; options.clearDraft(); localUnavailable = false; notify('saved'); }
        else checkpoint();
      } else if (result.status >= 500 || result.status === 429 || result.status === 408) { transient = true; notify('offline'); }
      else { blocked = true; notify('error'); }
    } catch { if (!disposed) { transient = true; notify('offline'); } }
    finally { saving = false; }
    if (disposed || blocked || !dirty) return;
    if (transient) {
      if (retries < 5) timer = setTimeout(() => { void flush(); }, Math.min(30_000, 1000 * 2 ** retries++));
    } else void flush();
  };
  return {
    changed(checkpointNow = true) {
      if (disposed) return;
      editing = false;
      generation++; dirty = true;
      if (checkpointNow) checkpoint();
      if (blocked) return;
      clearTimer(); notify('saving');
      timer = setTimeout(() => { void flush(); }, options.debounceMs ?? 1200);
    },
    /** Mark an active gesture dirty without serializing or sending each pointer/key event. */
    editing() { if (disposed) return; generation++; dirty = true; editing = true; clearTimer(); if (!blocked) notify('saving'); },
    flush,
    checkpoint,
    retry() { if (disposed || blocked) return; retries = 0; void flush(); },
    dispose() { disposed = true; clearTimer(); },
    get dirty() { return dirty; },
    get revision() { return revision; },
  };
}
