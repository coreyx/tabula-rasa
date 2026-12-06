/**
 * Offers shown above the library: the agent recovery notice, tabs left open when Chrome closed unexpectedly, and the
 * sync restore offer.
 */
import { useEffect, useState } from 'react';
import { CRASH_RECOVERY_KEY, type CrashRecovery } from '../../background/backups';
import { newId, type SavedTab } from '../../core/model';
import * as ops from '../../core/ops';
import { restoreTabs } from '../../core/restore';
import { getSyncRestoreOffer, mirrorGroupsToState, type MirrorGroup } from '../../core/safetynet';
import { AgentRecoveryNotice } from '../components/AgentRecoveryNotice';
import { IncognitoPrompt } from '../components/IncognitoPrompt';
import { useToast } from '../components/Toast';
import { plural, t } from '../i18n';
import { useActions } from '../library/actions';
import { useLib } from '../library/context';
import { Button } from '../components/Button';

const crashTabs = (r: CrashRecovery): SavedTab[] =>
  r.windows.flatMap((w) => w.tabs).map((tab) => ({ id: newId(), url: tab.url, title: tab.title || tab.url, pinned: tab.pinned || undefined }));

export function Banners() {
  return (
    <>
      <AgentRecoveryNotice />
      <IncognitoPrompt />
      <CrashBanner />
      <SyncOfferBanner />
    </>
  );
}

function CrashBanner() {
  const actions = useActions();
  const toast = useToast();
  const [rec, setRec] = useState<CrashRecovery | null>(null);

  useEffect(() => {
    let live = true;
    const read = () =>
      void chrome.storage.local.get(CRASH_RECOVERY_KEY).then((r) => {
        if (live) setRec((r[CRASH_RECOVERY_KEY] as CrashRecovery | undefined) ?? null);
      });
    read();
    const onChange = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && CRASH_RECOVERY_KEY in c) read();
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);

  if (!rec) return null;
  const tabs = crashTabs(rec);
  const dismiss = () => void chrome.storage.local.remove(CRASH_RECOVERY_KEY);
  const when = new Date(rec.sessionAt).toLocaleString();
  return (
    <div className="banner warn" role="alert">
      <p>{plural(tabs.length, 'crashTab', '$1 tab from your last session (at $2) wasn’t reopened after Chrome closed unexpectedly.', 'crashTabs', '$1 tabs from your last session (at $2) weren’t reopened after Chrome closed unexpectedly.', [when])}</p>
      <Button
       
        size="sm" variant="primary"
        onClick={async () => {
          const ok = await actions.run(t('opSaveCrash', 'Save tabs from last session'), (s) => ops.createGroup(s, { id: newId(), title: t('crashGroupTitle', 'Recovered $1', [when]), tabs }));
          if (ok) dismiss();
        }}
      >
        {t('saveAsGroup', 'Save as a group')}
      </Button>
      <Button
       
        size="sm"
        onClick={async () => {
          const r = await restoreTabs(tabs, { where: 'new' });
          if (r.failed.length) toast(plural(r.failed.length, 'restoreFailedTab', '$1 tab couldn’t be opened.', 'restoreFailedTabs', '$1 tabs couldn’t be opened.'), { kind: 'error' });
          dismiss();
        }}
      >
        {t('reopen', 'Reopen them')}
      </Button>
      <Button size="sm" variant="ghost" onClick={dismiss}>
        {t('dismiss', 'Dismiss')}
      </Button>
    </div>
  );
}

function SyncOfferBanner() {
  const lib = useLib();
  const actions = useActions();
  const [offer, setOffer] = useState<MirrorGroup[] | null>(null);
  const [hidden, setHidden] = useState(false);
  const empty = Object.keys(lib.state.groups).length === 0;

  useEffect(() => {
    if (!empty) return setOffer(null);
    let live = true;
    void getSyncRestoreOffer(lib.store.getState()).then((o) => live && setOffer(o));
    return () => {
      live = false;
    };
  }, [empty, lib.store]);

  if (!offer || hidden || !empty) return null;
  const tabCount = offer.reduce((n, g) => n + g.tabs.length, 0);
  return (
    <div className="banner" role="region" aria-label={t('syncOffer', 'Restore from Chrome sync')}>
      <p>{plural(offer.length, 'syncOfferOne', 'Your library is empty, but Chrome sync has a backup of $1 group ($2 tabs). Restore it?', 'syncOfferMany', 'Your library is empty, but Chrome sync has a backup of $1 groups ($2 tabs). Restore them?', [String(tabCount)])}</p>
      <Button size="sm" variant="primary" onClick={() => void actions.run(t('opRestoreSync', 'Restore from Chrome sync'), (s) => mirrorGroupsToState(offer, s))}>
        {t('restore', 'Restore')}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setHidden(true)}>
        {t('notNow', 'Not now')}
      </Button>
    </div>
  );
}
