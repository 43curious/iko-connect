import { useEffect, useState } from 'react';
import { Button, buttonVariants } from '../ui/button';
import { Input } from '../ui/input';

export default function ProjectShare({ projectId, csrfToken, automaticRouting }: { projectId: string; csrfToken: string; automaticRouting: boolean }) {
  const [path, setPath] = useState<string | null>(null);
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [notice, setNotice] = useState('');
  const endpoint = `/api/projects/${projectId}/share`;
  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) }).then(async response => {
      if (!response.ok) throw new Error();
      const share = await response.json() as { path: string | null };
      setPath(share.path); setReady(true);
    }).catch(() => { if (!controller.signal.aborted) setNotice('Could not load sharing settings. Reopen Export to try again.'); });
    return () => controller.abort();
  }, [endpoint]);

  const changeSharing = async (method: 'POST' | 'DELETE') => {
    setBusy(true); setNotice('');
    try {
      const response = await fetch(endpoint, {
        method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        ...(method === 'POST' ? { body: JSON.stringify({ automaticRouting }) } : {}),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error();
      const share = await response.json() as { path: string | null };
      setPath(share.path); setNotice(share.path ? 'View link ready.' : 'View link disabled. Previous links no longer work.');
    } catch { setNotice('Could not update sharing. Please try again.'); }
    finally { setBusy(false); }
  };
  const url = path ? new URL(path, window.location.origin).href : '';

  return <section aria-label="Project sharing"><h3>Read-only link</h3><p>Anyone with this link can view the latest saved diagram without an account. Changes appear when they reload. The link uses the routing mode selected when it was created.</p>
    {path ? <>
      <label>View link<Input aria-label="Read-only project link" readOnly value={url} onFocus={event => event.currentTarget.select()} /></label>
      <div className="toolbar-actions"><Button variant="outline" size="sm" onClick={async () => {
        try { await navigator.clipboard.writeText(url); setNotice('View link copied.'); }
        catch { setNotice('Select and copy the view link above.'); }
      }}>Copy link</Button><a className={buttonVariants({ variant: 'outline', size: 'sm' })} href={path} target="_blank" rel="noreferrer">Open view</a></div>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void changeSharing('DELETE')}>Disable view link</Button>
    </> : <Button size="sm" disabled={!ready || busy} onClick={() => void changeSharing('POST')}>{busy ? 'Creating link…' : 'Create view link'}</Button>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
