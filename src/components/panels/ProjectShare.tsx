import { useEffect, useState } from 'react';
import { Button, buttonVariants } from '../ui/button';
import { Input } from '../ui/input';
import type { PublishedRoute } from '../../server/projectShares';

type Share = { path: string | null; publishedAt: number | null };
const publishedLabel = (time: number | null) => time ? new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'before versions were published';

export default function ProjectShare({ projectId, csrfToken, automaticRouting, prepare }: { projectId: string; csrfToken: string; automaticRouting: boolean; prepare?: () => Promise<PublishedRoute[] | string> }) {
  const [share, setShare] = useState<Share>({ path: null, publishedAt: null });
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [notice, setNotice] = useState('');
  const endpoint = `/api/projects/${projectId}/share`;
  const path = share.path;
  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) }).then(async response => {
      if (!response.ok) throw new Error();
      const result = await response.json() as Share;
      setShare({ path: result.path, publishedAt: result.publishedAt ?? null }); setReady(true);
    }).catch(() => { if (!controller.signal.aborted) setNotice('Could not load sharing settings. Reopen Export to try again.'); });
    return () => controller.abort();
  }, [endpoint]);

  const changeSharing = async (method: 'POST' | 'DELETE') => {
    setBusy(true); setNotice('');
    try {
      let routes: PublishedRoute[] = [];
      if (method === 'POST' && prepare) {
        setNotice('Preparing this version…');
        const prepared = await prepare();
        if (typeof prepared === 'string') { setNotice(prepared); return; }
        routes = prepared;
      }
      const response = await fetch(endpoint, {
        method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        ...(method === 'POST' ? { body: JSON.stringify({ automaticRouting, routes }) } : {}),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error();
      const result = await response.json() as Share;
      const republished = method === 'POST' && !!path;
      setShare({ path: result.path, publishedAt: result.publishedAt ?? null });
      setNotice(result.path ? republished ? 'Published. Readers see this version when they reload.' : 'View link ready.' : 'View link disabled. Previous links no longer work.');
    } catch { setNotice('Could not update sharing. Please try again.'); }
    finally { setBusy(false); }
  };
  const url = path ? new URL(path, window.location.origin).href : '';

  return <section aria-label="Project sharing"><h3>Read-only link</h3><p>Anyone with this link can view the version you publish, without an account. Edits you make afterwards stay private until you publish again.</p>
    {path ? <>
      <label>View link<Input aria-label="Read-only project link" readOnly value={url} onFocus={event => event.currentTarget.select()} /></label>
      <p className="share-published">Published {publishedLabel(share.publishedAt)}</p>
      <div className="toolbar-actions"><Button size="sm" disabled={busy} onClick={() => void changeSharing('POST')}>{busy ? 'Publishing…' : 'Publish current version'}</Button><Button variant="outline" size="sm" onClick={async () => {
        try { await navigator.clipboard.writeText(url); setNotice('View link copied.'); }
        catch { setNotice('Select and copy the view link above.'); }
      }}>Copy link</Button><a className={buttonVariants({ variant: 'outline', size: 'sm' })} href={path} target="_blank" rel="noreferrer">Open view</a></div>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void changeSharing('DELETE')}>Disable view link</Button>
    </> : <Button size="sm" disabled={!ready || busy} onClick={() => void changeSharing('POST')}>{busy ? 'Creating link…' : 'Create view link'}</Button>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
