type DeletedAccount = { accountId: string; projectIds: string[] };
const channelName = 'iko-account-lifecycle';

/** Remove only this account's known caches; other accounts sharing the browser keep theirs. */
export function clearAccountStorage({ accountId, projectIds }: DeletedAccount, storage?: Storage) {
  try {
    storage ??= localStorage;
    for (const prefix of ['audiopatch-components', 'audiopatch-hidden-components', 'audiopatch-category-catalog', 'iko-library-draft', 'iko-library-revision']) storage.removeItem(`${prefix}:${accountId}`);
    for (const id of projectIds) storage.removeItem(`iko-connect-draft:${id}`);
    if (storage.getItem('iko-legacy-library-owner') === accountId) {
      for (const key of ['iko-legacy-library-owner', 'audiopatch-components', 'audiopatch-hidden-components', 'audiopatch-category-catalog']) storage.removeItem(key);
    }
  } catch { /* Deletion still succeeds when browser storage is disabled. */ }
}

export function publishAccountDeletion(data: DeletedAccount) {
  clearAccountStorage(data);
  try {
    const channel = new BroadcastChannel(channelName);
    channel.postMessage(data); channel.close();
  } catch { /* Other tabs still lose server access when browser messaging is unavailable. */ }
}

export function listenForAccountDeletion(accountId: string, stopSaving?: () => void) {
  let channel: BroadcastChannel;
  try { channel = new BroadcastChannel(channelName); } catch { return () => {}; }
  channel.onmessage = ({ data }: MessageEvent<DeletedAccount>) => {
    if (data?.accountId !== accountId || !Array.isArray(data.projectIds)) return;
    stopSaving?.(); window.dispatchEvent(new Event('iko-account-deleted'));
    clearAccountStorage(data); location.replace('/login/?deleted=1');
  };
  return () => channel.close();
}
