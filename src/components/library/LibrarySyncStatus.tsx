import { useSyncExternalStore } from 'react';
import { subscribeLibrary, libraryNotice, retryLibrary, exportLibrary, reloadAccountLibrary } from './accountLibrary';
import { Button } from '../ui/button';
export default function LibrarySyncStatus() {
  const status = useSyncExternalStore(subscribeLibrary, libraryNotice, libraryNotice);
  const message = { saved: 'Library saved to your account.', saving: 'Saving library…', offline: 'Library save pending. Your changes will retry when connected.', conflict: 'Library changed in another browser. Export your changes or reload the account copy.', expired: 'Your session expired. Export your changes and sign in again.', error: 'Library could not be saved. Export your changes before reloading.' }[status.state];
  return <div className="library-storage-note" role="status"><span>{message}{status.localUnavailable && ' Local draft storage is unavailable.'}</span>{status.state === 'offline' && <Button variant="outline" size="sm" onClick={retryLibrary}>Retry library save</Button>}{['conflict', 'error'].includes(status.state) && <Button variant="outline" size="sm" onClick={() => void reloadAccountLibrary()}>Reload library</Button>}{status.state === 'expired' && <a href="/login/">Sign in again</a>}<Button variant="outline" size="sm" onClick={exportLibrary}>Export library</Button></div>;
}
