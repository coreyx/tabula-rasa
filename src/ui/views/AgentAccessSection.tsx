/**
 * The Agent access section of Settings (REQ-1, REQ-2.0.3, REQ-7.0.4, REQ-8): the access level, the connector's
 * status with "Check again", the extension ID and install command, how many agent snapshots to keep, and the log of
 * agent changes with "Restore to before this" and "Clear log". The recovery notice shows here too while agent
 * changes are paused (REQ-7.0.3).
 *
 * The status is what the service worker publishes in session storage (design decision 7); this page only reads it.
 * Restoring runs here, like a restore from the Backups page: it replaces the library through this page's store, so
 * the dashboard's Undo reverses it (AC 7.3).
 */
import { useEffect, useId, useState } from 'react';
import { COUNT_KEYS, type AgentLogEntry, type ChangeCounts, type CountKey } from '../../agent/schemas';
import { AGENT_LOG_KEY, clearAgentLog, listAgentLog } from '../../core/agentlog';
import { AGENT_SNAPSHOT_RANGE, type AgentAccess } from '../../core/settings';
import type { AgentStatus } from '../../background/agent/connection';
import { restoreSnapshot } from '../agent/restore';
import { AgentRecoveryNotice } from '../components/AgentRecoveryNotice';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { NumberSetting } from '../components/NumberSetting';
import { useToast } from '../components/Toast';
import { useSettings } from '../hooks';
import { plural, t } from '../i18n';
import { writeClipboard } from '../library/actions';
import { useLib } from '../library/context';
import { formatDateTime, onLocalKeys } from './util';

/** Session storage key the service worker publishes the connector's status under (mirrors connection.ts). */
const STATUS_KEY = 'agentStatus';
/** Where the connector's setup instructions live. */
export const CONNECTOR_DOCS_URL = 'https://github.com/coreyx/tabula-rasa#agent-access';
/** Log entries shown before "Show all". */
const LOG_PREVIEW = 20;

/** The command that installs the connector for this extension, run from a copy of the Tabula Rasa source. */
export function installCommand(extensionId: string): string {
  return `npm run mcp:install -- --extension-id ${extensionId}`;
}

/** The status line for a published status; `undefined` means the service worker hasn't published one yet. */
export function statusText(status: AgentStatus | undefined, level: AgentAccess): string {
  if (level === 'off' || status?.state === 'off') return t('agStOff', 'Agent access is off.');
  switch (status?.state) {
    case 'not-installed':
      return t('agStNotInstalled', 'Connector not installed. Follow the steps below to set it up.');
    case 'waiting':
      return t('agStWaiting', 'Waiting for an agent');
    case 'connected':
      return t('agStConnected', 'Connected: $1', [status.clients.map((c) => c.name).join(', ')]);
    case 'restart-needed':
      return t('agStRestart', 'Chrome needs to restart Tabula Rasa to finish turning on agent access.');
    case 'wrong-extension':
    case 'busy':
    case 'error':
      return status.message ?? t('agStError', 'The connector reported a problem. Press Check again.');
    default:
      return t('agStChecking', 'Checking the connector…');
  }
}

/** One change's counts as words, e.g. "3 groups moved, 1 folder created". Empty when nothing was counted. */
export function countsText(counts: ChangeCounts | undefined): string {
  if (!counts) return '';
  return COUNT_KEYS.filter((k) => counts[k])
    .map((k) => countText(k, counts[k]!))
    .join(', ');
}

function countText(key: CountKey, n: number): string {
  switch (key) {
    case 'foldersCreated':
      return plural(n, 'agFoldersCreatedOne', '1 folder created', 'agFoldersCreatedMany', '$1 folders created');
    case 'foldersRenamed':
      return plural(n, 'agFoldersRenamedOne', '1 folder renamed', 'agFoldersRenamedMany', '$1 folders renamed');
    case 'foldersMoved':
      return plural(n, 'agFoldersMovedOne', '1 folder moved', 'agFoldersMovedMany', '$1 folders moved');
    case 'foldersDeleted':
      return plural(n, 'agFoldersDeletedOne', '1 folder deleted', 'agFoldersDeletedMany', '$1 folders deleted');
    case 'groupsCreated':
      return plural(n, 'agGroupsCreatedOne', '1 group created', 'agGroupsCreatedMany', '$1 groups created');
    case 'groupsRenamed':
      return plural(n, 'agGroupsRenamedOne', '1 group renamed', 'agGroupsRenamedMany', '$1 groups renamed');
    case 'groupsMoved':
      return plural(n, 'agGroupsMovedOne', '1 group moved', 'agGroupsMovedMany', '$1 groups moved');
    case 'groupsMerged':
      return plural(n, 'agGroupsMergedOne', '1 group merged', 'agGroupsMergedMany', '$1 groups merged');
    case 'groupsDeleted':
      return plural(n, 'agGroupsDeletedOne', '1 group deleted', 'agGroupsDeletedMany', '$1 groups deleted');
    case 'tabsMoved':
      return plural(n, 'agTabsMovedOne', '1 tab moved', 'agTabsMovedMany', '$1 tabs moved');
    case 'tabsDeleted':
      return plural(n, 'agTabsDeletedOne', '1 tab deleted', 'agTabsDeletedMany', '$1 tabs deleted');
    case 'tabsSaved':
      return plural(n, 'agTabsSavedOne', '1 tab saved', 'agTabsSavedMany', '$1 tabs saved');
    case 'tagsChanged':
      return plural(n, 'agTagsChangedOne', '1 tag change', 'agTagsChangedMany', '$1 tag changes');
  }
}

/** What happened to a logged request, with the reason when it was refused (AC 8.3). */
export function resultText(entry: AgentLogEntry): string {
  switch (entry.result) {
    case 'applied':
      return t('agResApplied', 'Applied');
    case 'dry-run':
      return t('agResDryRun', 'Dry run, nothing changed');
    case 'rolled-back':
      return t('agResRolledBack', 'Rolled back, nothing changed');
    case 'failed':
      return t('agResFailed', 'Failed');
    case 'refused':
      return t('agResRefused', 'Refused: $1', [reasonText(entry.code)]);
  }
}

function reasonText(code: string | undefined): string {
  switch (code) {
    case 'read-only':
      return t('agWhyReadOnly', 'access is Read only');
    case 'conflict':
      return t('agWhyConflict', 'the library had changed since the agent read it');
    case 'invalid':
      return t('agWhyInvalid', 'the request was not valid');
    case 'not-found':
      return t('agWhyNotFound', 'something it named no longer exists');
    case 'locked':
      return t('agWhyLocked', 'it would have changed a locked group');
    case 'too-large':
      return t('agWhyTooLarge', 'the request was too large');
    case 'recovery-needed':
      return t('agWhyRecovery', 'agent changes are paused until the library is restored');
    default:
      return code ?? t('agWhyUnknown', 'no reason given');
  }
}

/** The status the service worker publishes, kept current as it changes. */
function useAgentStatus(): AgentStatus | undefined {
  const [status, setStatus] = useState<AgentStatus | undefined>();
  useEffect(() => {
    let live = true;
    void chrome.storage.session
      .get(STATUS_KEY)
      .then((v) => live && setStatus(v[STATUS_KEY] as AgentStatus | undefined));
    const fn = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && STATUS_KEY in changes)
        setStatus(changes[STATUS_KEY].newValue as AgentStatus | undefined);
    };
    chrome.storage.onChanged.addListener(fn);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(fn);
    };
  }, []);
  return status;
}

/** The agent log, newest first; null while loading. */
function useAgentLog(): AgentLogEntry[] | null {
  const [log, setLog] = useState<AgentLogEntry[] | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => void listAgentLog().then((l) => live && setLog(l));
    load();
    const off = onLocalKeys([AGENT_LOG_KEY], load);
    return () => {
      live = false;
      off();
    };
  }, []);
  return log;
}

export function AgentAccessSection() {
  const [s, set] = useSettings();
  const { store } = useLib();
  const toast = useToast();
  const status = useAgentStatus();
  const log = useAgentLog();
  const [checking, setChecking] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const levelName = useId();
  const extensionId = chrome.runtime.id;
  const command = installCommand(extensionId);

  const levels: { value: AgentAccess; label: string; help: string }[] = [
    { value: 'off', label: t('agOff', 'Off'), help: t('agOffH', 'Agents can’t reach your library.') },
    {
      value: 'read',
      label: t('agRead', 'Read only'),
      help: t('agReadH', 'Agents can read your library and open tabs, and change nothing.'),
    },
    {
      value: 'write',
      label: t('agWrite', 'Read and change'),
      help: t(
        'agWriteH',
        'Agents can also organize your library. A snapshot is taken before every change, and you can undo it.',
      ),
    },
  ];

  /** Turning access on needs Chrome's permission to talk to the connector; declined, the level stays Off (AC 1.3). */
  const setLevel = async (level: AgentAccess) => {
    if (level !== 'off') {
      let granted = false;
      try {
        granted = await chrome.permissions.request({ permissions: ['nativeMessaging'] });
      } catch (e) {
        console.warn('Tabula Rasa: permission request failed', e);
      }
      if (!granted) {
        toast(t('agDenied', 'Agent access needs permission to talk to the connector on this computer.'), {
          kind: 'error',
        });
        return;
      }
    }
    set({ agentAccess: level });
  };

  const checkAgain = async () => {
    setChecking(true);
    try {
      await chrome.runtime.sendMessage({ type: 'agentCheckAgain' });
    } finally {
      setChecking(false);
    }
  };

  const copyCommand = async () => {
    const ok = await writeClipboard(command);
    if (ok) setAnnouncement(t('agCopied', 'Install command copied.'));
    else toast(t('agCopyFailed', 'Couldn’t copy to the clipboard.'), { kind: 'error' });
  };

  /** Puts the library back to the snapshot taken just before an agent change; Undo reverses it (AC 7.3). */
  const restoreBefore = async (entry: AgentLogEntry) => {
    setBusy(entry.id);
    try {
      const label = t('agOpRestore', 'Restore to before: $1', [entry.summary]);
      const restored = entry.snapshotTs !== undefined && (await restoreSnapshot(store, entry.snapshotTs, label, s.snapshotLimit));
      if (!restored) {
        toast(t('agSnapGone', 'The snapshot taken before that change is no longer kept.'), { kind: 'error' });
        return;
      }
      toast(label, { onUndo: () => void store.undo() });
      setAnnouncement(t('agRestored', 'Library restored to before that change.'));
    } catch {
      toast(t('agRestoreFailed', 'Couldn’t restore. Your library wasn’t changed.'), { kind: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const clearLog = async () => {
    await clearAgentLog();
    setAnnouncement(t('agCleared', 'Log cleared. The snapshots are kept on the Backups page.'));
  };

  const state = s.agentAccess === 'off' ? 'off' : status?.state;
  const needsSetup = state === 'not-installed' || state === 'wrong-extension';
  const shown = log && !showAll ? log.slice(0, LOG_PREVIEW) : log;

  return (
    <div className="v-agent">
      <AgentRecoveryNotice />
      <p className="v-sub">
        {t(
          'agIntro',
          'Let AI agents on this computer, such as a coding assistant, read and organize your library through the Tabula Rasa connector. What an agent reads goes to that agent: a cloud AI sends it to its provider, while a local AI keeps it on your computer.',
        )}
      </p>

      <fieldset className="v-fieldset">
        <legend className="v-setting-label">{t('agLevel', 'What agents may do')}</legend>
        {levels.map((l) => (
          <label key={l.value} className="v-radio">
            <input
              type="radio"
              name={levelName}
              checked={s.agentAccess === l.value}
              onChange={() => void setLevel(l.value)}
            />
            <span>
              <strong>{l.label}</strong> <span className="v-muted">{l.help}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="v-actions">
        <p className="v-status" role="status" aria-live="polite">
          <strong>{t('agStatus', 'Status:')}</strong> {statusText(status, s.agentAccess)}
          {state === 'connected' && status?.hostVersion
            ? ` (${t('agConnectorVersion', 'connector $1', [status.hostVersion])})`
            : ''}
        </p>
        {s.agentAccess !== 'off' && (
          <Button size="sm" disabled={checking} onClick={() => void checkAgain()}>
            <Icon name="restore" /> {t('agCheckAgain', 'Check again')}
          </Button>
        )}
        {state === 'restart-needed' && (
          // Chrome gives a service worker that started before the grant no connectNative, ever; only a restart of the
          // extension helps, and it closes this page, so the user clicks it rather than it happening on its own.
          <Button size="sm" onClick={() => chrome.runtime.reload()}>
            <Icon name="restore" /> {t('agRestart', 'Restart Tabula Rasa')}
          </Button>
        )}
      </div>
      {state === 'restart-needed' && (
        <p className="v-sub">
          {t('agRestartNote', 'Restarting closes Tabula Rasa’s open pages, including this one. Your library and settings are kept.')}
        </p>
      )}

      <details className="v-details" open={needsSetup || undefined}>
        <summary>{t('agSetup', 'Set up the connector')}</summary>
        <p className="v-sub">
          {t(
            'agSetupH',
            'In a copy of the Tabula Rasa source, with Node.js 22 or later, run this command. It prints the settings to add to your agent.',
          )}
        </p>
        <p className="v-sub">
          {t('agExtId', 'Extension ID:')} <code>{extensionId}</code>
        </p>
        <div className="v-inline-form">
          <code className="v-command">{command}</code>
          <Button size="sm" onClick={() => void copyCommand()}>
            <Icon name="copy" /> {t('agCopy', 'Copy')}
          </Button>
        </div>
        <p className="v-sub">
          <a href={CONNECTOR_DOCS_URL} target="_blank" rel="noreferrer">
            {t('agDocs', 'Connector instructions')}
          </a>
        </p>
      </details>

      <NumberSetting
        label={t('agSnapLimit', 'Agent snapshots to keep')}
        hint={t('agSnapLimitH', 'Kept apart from your other snapshots, so agent activity never pushes those out.')}
        value={s.agentSnapshotLimit}
        min={AGENT_SNAPSHOT_RANGE[0]}
        max={AGENT_SNAPSHOT_RANGE[1]}
        onChange={(v) => set({ agentSnapshotLimit: v })}
      />

      <h3 className="v-setting-label">{t('agRecent', 'Recent agent changes')}</h3>
      {log === null ? (
        <p className="v-empty">{t('agLoading', 'Loading…')}</p>
      ) : !log.length ? (
        <p className="v-empty">{t('agNoChanges', 'No agent changes yet.')}</p>
      ) : (
        <>
          <ul className="v-rows v-agent-log">
            {shown!.map((e) => {
              const when = formatDateTime(e.at);
              const counts = countsText(e.counts);
              return (
                <li key={e.id} className="v-row">
                  <div className="v-row-main">
                    <span className="v-row-title">{e.summary}</span>
                    <span className="v-row-sub">
                      <time dateTime={new Date(e.at).toISOString()}>{when}</time> · {e.client.name} · {resultText(e)}
                      {counts ? ` · ${counts}` : ''}
                    </span>
                  </div>
                  {e.result === 'applied' && e.snapshotTs !== undefined && (
                    <Button
                      size="sm"
                      disabled={busy === e.id}
                      onClick={() => void restoreBefore(e)}
                      aria-label={t('agRestoreBeforeA', 'Restore to before “$1”, $2', [e.summary, when])}
                    >
                      <Icon name="restore" /> {t('agRestoreBefore', 'Restore to before this')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="v-actions">
            {log.length > LOG_PREVIEW && (
              <Button size="sm" onClick={() => setShowAll(!showAll)}>
                {showAll ? t('agShowFewer', 'Show fewer') : t('agShowAll', 'Show all $1', [log.length])}
              </Button>
            )}
            <Button size="sm" variant="danger-quiet" onClick={() => void clearLog()}>
              <Icon name="trash" /> {t('agClear', 'Clear log')}
            </Button>
          </div>
        </>
      )}
      <p className="vh" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
