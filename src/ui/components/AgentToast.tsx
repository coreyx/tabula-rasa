/**
 * Tells the user when an agent changes the library while a dashboard or side panel is open (REQ-8.0.2): a toast naming
 * the agent and its summary, with Undo. It watches the agent log, which the service worker appends to after each
 * change, and shows only entries that arrive while this page is open, so reopening a page doesn't replay old changes.
 */
import { useEffect, useRef } from 'react';
import type { AgentLogEntry } from '../../agent/schemas';
import { AGENT_LOG_KEY, listAgentLog } from '../../core/agentlog';
import type { Store } from '../../core/store';
import { t } from '../i18n';
import { useLib } from '../library/context';
import { onLocalKeys } from '../views/util';
import { useToast, type ToastOptions } from './Toast';

/**
 * Undoes one agent change from its toast. The change is reversed only while it is still the newest entry in the undo
 * history, which is where the service tags it with its change id; otherwise Undo would reverse something else.
 * Resolves false when the change is no longer the newest.
 */
export async function undoAgentChange(store: Store, changeId: string): Promise<boolean> {
  if (store.lastUndoTag() !== changeId) return false;
  await store.undo();
  return true;
}

/** The toast's text: who changed the library, and the summary the agent gave. */
export function agentToastText(entry: AgentLogEntry): string {
  return t('agToast', '$1 changed your library: $2', [entry.client.name, entry.summary]);
}

/**
 * The toast's Undo for one entry. An undo of an undo has nothing sensible to reverse from a toast, so only other
 * changes offer it; when other changes came after this one, Undo says how to get back instead.
 */
function toastOptions(
  e: AgentLogEntry,
  store: Store,
  toast: (message: string, opts?: ToastOptions) => void,
): ToastOptions {
  if (e.tool === 'undo_last_change') return {};
  return {
    onUndo: () =>
      void undoAgentChange(store, e.id).then(
        (done) => {
          if (!done)
            toast(
              t(
                'agUndoNotNewest',
                'Other changes came after that one, so Undo can’t reverse it alone. Use Restore to before this in Settings, under Agent access.',
              ),
              { kind: 'error' },
            );
        },
        () => toast(t('agUndoFailed', 'Couldn’t undo that change.'), { kind: 'error' }),
      ),
  };
}

/** Renders nothing itself; shows a toast for each agent change applied while it is mounted. */
export function AgentToast() {
  const { store } = useLib();
  const toast = useToast();
  // Undefined until the log has been read once; everything in it then counts as already seen.
  const seen = useRef<Set<string> | undefined>(undefined);

  useEffect(() => {
    let live = true;
    const load = () =>
      void listAgentLog().then((log) => {
        if (!live) return;
        if (!seen.current) {
          seen.current = new Set(log.map((e) => e.id));
          return;
        }
        const fresh = log.filter((e) => !seen.current!.has(e.id));
        for (const e of fresh) seen.current.add(e.id);
        // The log is newest first; toasts read best in the order the changes happened.
        for (const e of fresh.reverse())
          if (e.result === 'applied') toast(agentToastText(e), toastOptions(e, store, toast));
      });
    load();
    const off = onLocalKeys([AGENT_LOG_KEY], load);
    return () => {
      live = false;
      off();
    };
  }, [store, toast]);

  return null;
}
