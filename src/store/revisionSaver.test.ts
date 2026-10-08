import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRevisionSaver } from './revisionSaver';
import type { SaveResponse } from './revisionSaver';

afterEach(() => vi.useRealTimers());
const setup = () => {
  vi.useFakeTimers();
  let document = { value: 'first' };
  const save = vi.fn<(value: { value: string }, revision: number) => Promise<SaveResponse>>().mockResolvedValue({ status: 200, revision: 2 });
  const writeDraft = vi.fn(() => true), clearDraft = vi.fn(), onNotice = vi.fn();
  const saver = createRevisionSaver({ revision: 1, getDocument: () => document, save, writeDraft, clearDraft, onNotice });
  return { saver, save, writeDraft, clearDraft, onNotice, edit: (value: string) => { document = { value }; saver.changed(); } };
};
describe('revision save coordination', () => {
  it('retries a temporary 503 with the same revision and latest document', async () => {
    const x = setup(); x.save.mockResolvedValueOnce({ status: 503 }); x.edit('offline');
    await vi.advanceTimersByTimeAsync(1200);
    expect(x.onNotice).toHaveBeenLastCalledWith({ state: 'offline', localUnavailable: false });
    x.edit('latest'); await vi.advanceTimersByTimeAsync(1200);
    expect(x.save).toHaveBeenLastCalledWith({ value: 'latest' }, 1);
    expect(x.clearDraft).toHaveBeenCalledOnce(); expect(x.saver.dirty).toBe(false);
  });
  it('serializes edits made during a request and checkpoints the new revision', async () => {
    const x = setup(); let complete!: (response: SaveResponse) => void;
    x.save.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; })).mockResolvedValue({ status: 200, revision: 3 });
    x.edit('first'); const pending = x.saver.flush(); x.edit('second'); await x.saver.flush();
    expect(x.save).toHaveBeenCalledOnce(); complete({ status: 200, revision: 2 }); await pending; await Promise.resolve();
    expect(x.save).toHaveBeenLastCalledWith({ value: 'second' }, 2);
    expect(x.writeDraft).toHaveBeenCalledWith(2, { value: 'second' }); expect(x.saver.revision).toBe(3);
  });
  it('keeps an active edit dirty when an older in-flight save completes, without serializing each key', async () => {
    const x=setup();let complete!:(response:SaveResponse)=>void;
    x.save.mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve;})).mockResolvedValue({status:200,revision:3});
    x.edit('older');const pending=x.saver.flush();const drafts=x.writeDraft.mock.calls.length;
    for(let i=0;i<100;i++) x.saver.editing();
    expect(x.writeDraft.mock.calls.length).toBe(drafts);
    complete({status:200,revision:2});await pending;
    expect(x.clearDraft).not.toHaveBeenCalled();expect(x.saver.dirty).toBe(true);expect(x.save).toHaveBeenCalledOnce();
    x.edit('committed');await x.saver.flush();expect(x.save).toHaveBeenLastCalledWith({value:'committed'},2);
  });
  it.each([[409, 'conflict'], [401, 'expired'], [403, 'expired'], [413, 'error']] as const)('retains drafts and stops retrying on %s', async (status, state) => {
    const x = setup(); x.save.mockResolvedValue({ status }); x.edit('retain'); await x.saver.flush();
    x.saver.retry(); x.edit('new edit'); await vi.advanceTimersByTimeAsync(60_000);
    expect(x.save).toHaveBeenCalledOnce(); expect(x.clearDraft).not.toHaveBeenCalled();
    expect(x.onNotice).toHaveBeenLastCalledWith({ state, localUnavailable: false }); expect(x.saver.dirty).toBe(true);
  });
  it('exposes exhausted local storage and preserves edits until a server save succeeds', async () => {
    const x = setup(); x.writeDraft.mockReturnValue(false); x.save.mockRejectedValue(new Error('network'));
    x.edit('unsaved'); await x.saver.flush();
    expect(x.onNotice).toHaveBeenLastCalledWith({ state: 'offline', localUnavailable: true });
    x.save.mockResolvedValue({ status: 200, revision: 2 }); x.saver.retry(); await Promise.resolve(); await Promise.resolve();
    expect(x.onNotice).toHaveBeenLastCalledWith({ state: 'saved', localUnavailable: false });
  });
  it('bounds automatic retry attempts and never clears a newer draft after disposal', async () => {
    const x = setup(); x.save.mockRejectedValue(new Error('network')); x.edit('retry');
    await vi.advanceTimersByTimeAsync(120_000); expect(x.save).toHaveBeenCalledTimes(6);
    let complete!: (response: SaveResponse) => void;
    x.save.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    x.saver.retry(); x.saver.dispose(); complete({ status: 200, revision: 2 }); await Promise.resolve();
    expect(x.clearDraft).not.toHaveBeenCalled();
  });
});
