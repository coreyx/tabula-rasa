/**
 * The question shown in the popup and on the dashboard when a save held incognito tabs back (incognitoSaving: "ask").
 * It is the always-available way to answer: the notification can be blocked or missed, but this stays until the user
 * picks "Save them" or "Leave open". The service worker owns the held-back tabs, so the page only lists the waiting
 * questions and sends the answer; renders nothing while none is waiting.
 */
import { useCallback, useEffect, useState } from 'react';
import type { PendingIncognito } from '../../background/save';
import { plural, t } from '../i18n';
import { Button } from './Button';

/** Session-storage key prefix of a waiting question (mirrors INCOGNITO_NOTIFICATION_PREFIX in the service worker). */
const KEY_PREFIX = 'tr-incognito:';

/** The waiting questions, kept current as the service worker adds or removes them. */
function usePending(): [PendingIncognito[], () => void] {
  const [pending, setPending] = useState<PendingIncognito[]>([]);
  const refresh = useCallback(() => {
    void Promise.resolve()
      .then(() => chrome.runtime.sendMessage({ type: 'incognitoPending' }))
      .then((r: { ok?: boolean; pending?: PendingIncognito[] } | undefined) => setPending(r?.ok ? (r.pending ?? []) : []))
      .catch(() => setPending([]));
  }, []);
  useEffect(() => {
    refresh();
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && Object.keys(changes).some((k) => k.startsWith(KEY_PREFIX))) refresh();
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, [refresh]);
  return [pending, refresh];
}

/** One banner per waiting question, each with "Save them" and "Leave open". */
export function IncognitoPrompt() {
  const [pending, refresh] = usePending();
  const [busy, setBusy] = useState(false);
  if (!pending.length) return null;

  const answer = async (id: string, type: 'incognitoConfirm' | 'incognitoDismiss') => {
    setBusy(true);
    try {
      await chrome.runtime.sendMessage({ type, id });
    } catch (e) {
      console.warn('Tabula Rasa: could not answer the incognito question', e);
    } finally {
      setBusy(false);
      refresh();
    }
  };

  return (
    <>
      {pending.map((p) => (
        <div key={p.id} className="banner warn incognito-prompt" role="alert">
          <p>
            <strong>
              {plural(p.count, 'incPromptOne', '1 incognito tab wasn’t saved.', 'incPromptMany', '$1 incognito tabs weren’t saved.')}
            </strong>{' '}
            {t('incPromptHint', 'Saving them keeps them permanently in your library, backups and exports.')}
          </p>
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void answer(p.id, 'incognitoConfirm')}>
            {t('incSaveThem', 'Save them')}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void answer(p.id, 'incognitoDismiss')}>
            {t('incLeaveOpen', 'Leave open')}
          </Button>
        </div>
      ))}
    </>
  );
}
