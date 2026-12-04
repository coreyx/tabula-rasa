/**
 * The notice shown when an agent change failed and rolling it back failed too (REQ-7.0.3). The service worker sets a
 * lock in session storage, refuses further agent changes, and keeps the snapshot taken before the change. The notice
 * stays until the user restores that snapshot or dismisses it; either clears the lock so agents can work again.
 */
import { useEffect, useState } from 'react';
import { useSettings } from '../hooks';
import { t } from '../i18n';
import { restoreSnapshot } from '../agent/restore';
import { useLib } from '../library/context';
import { Button } from './Button';
import { useToast } from './Toast';

/** Session storage key of the lock (mirrors AGENT_LOCKED_KEY in the service worker, which this page doesn't load). */
export const AGENT_LOCKED_KEY = 'agentLocked';

/** What the lock holds: when it was set, and the snapshot with the library from before the failed change. */
export interface AgentLock {
  at: number;
  snapshotTs: number;
}

/** The lock while it is set, kept current as the service worker sets or clears it. */
function useAgentLock(): AgentLock | undefined {
  const [lock, setLock] = useState<AgentLock | undefined>();
  useEffect(() => {
    let live = true;
    void chrome.storage.session
      .get(AGENT_LOCKED_KEY)
      .then((v) => live && setLock(v[AGENT_LOCKED_KEY] as AgentLock | undefined));
    const fn = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && AGENT_LOCKED_KEY in changes)
        setLock(changes[AGENT_LOCKED_KEY].newValue as AgentLock | undefined);
    };
    chrome.storage.onChanged.addListener(fn);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(fn);
    };
  }, []);
  return lock;
}

/** The persistent notice with Restore and Dismiss; renders nothing while no lock is set. */
export function AgentRecoveryNotice() {
  const lock = useAgentLock();
  const { store } = useLib();
  const [settings] = useSettings();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!lock) return null;

  const clear = () => chrome.storage.session.remove(AGENT_LOCKED_KEY);
  const restore = async () => {
    setBusy(true);
    try {
      const label = t('agOpRecover', 'Restore to before the failed agent change');
      if (!(await restoreSnapshot(store, lock.snapshotTs, label, settings.snapshotLimit))) {
        toast(t('agSnapGone', 'The snapshot taken before that change is no longer kept.'), { kind: 'error' });
        return;
      }
      await clear();
      toast(label, { onUndo: () => void store.undo() });
    } catch {
      toast(t('agRestoreFailed', 'Couldn’t restore. Your library wasn’t changed.'), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="banner warn agent-recovery" role="alert">
      <p>
        <strong>{t('agRecoverTitle', 'An agent change could not be rolled back automatically.')}</strong>{' '}
        {t(
          'agRecoverBody',
          'Agent changes are paused. Restore puts your library back to how it was just before that change; Dismiss keeps it as it is now.',
        )}
      </p>
      <Button size="sm" variant="primary" disabled={busy} onClick={() => void restore()}>
        {t('agRecoverRestore', 'Restore')}
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void clear()}>
        {t('dismiss', 'Dismiss')}
      </Button>
    </div>
  );
}
