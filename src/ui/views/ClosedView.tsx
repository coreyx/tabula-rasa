/** Recently closed history (REQ-13): grouped by day, searchable, with reopen, save to a group and delete. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { addHistory, clearHistory, HISTORY_KEY, loadHistory, removeHistory, type ClosedEntry } from '../../core/history';
import { newId, type Id, type SavedTab } from '../../core/model';
import { createGroup, defaultGroupTitle } from '../../core/ops';
import { isRestorable } from '../../core/restore';
import { foldText } from '../../core/search';
import { ConfirmDialog, Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toast';
import { plural, t } from '../i18n';
import { useActions } from '../library/actions';
import { useLib } from '../library/context';
import { Favicon } from '../library/Favicon';
import { dayLabel, folderOptions, formatTime, hostOf, indentLabel, onLocalKeys, startOfDay } from './util';
import '../styles/views.css';

export type ClosedRange = 'today' | 'yesterday' | '7' | '30' | 'all';
const PAGE = 300;

/** Pure filter used by the view (exported for tests). */
export function filterClosed(entries: ClosedEntry[], range: ClosedRange, query: string, now: number = Date.now()): ClosedEntry[] {
  const today = startOfDay(now);
  let from = -Infinity;
  let to = Infinity;
  if (range === 'today') from = today;
  else if (range === 'yesterday') { from = startOfDay(now, -1); to = today; }
  else if (range === '7') from = startOfDay(now, -6);
  else if (range === '30') from = startOfDay(now, -29);
  const words = foldText(query).split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    if (e.closedAt < from || e.closedAt >= to) return false;
    if (!words.length) return true;
    const hay = foldText(e.title + ' ' + e.url);
    return words.every((w) => hay.includes(w));
  });
}

/** Groups entries (already newest first) into days. */
export function groupByDay(entries: ClosedEntry[]): { day: number; entries: ClosedEntry[] }[] {
  const out: { day: number; entries: ClosedEntry[] }[] = [];
  for (const e of entries) {
    const day = startOfDay(e.closedAt);
    const last = out.at(-1);
    if (last && last.day === day) last.entries.push(e);
    else out.push({ day, entries: [e] });
  }
  return out;
}

export function ClosedView() {
  const { state, settings } = useLib();
  const actions = useActions();
  const toast = useToast();
  const [entries, setEntries] = useState<ClosedEntry[] | null>(null);
  const [query, setQuery] = useState('');
  const [range, setRange] = useState<ClosedRange>('all');
  const [selected, setSelected] = useState<Set<Id>>(new Set());
  const [limit, setLimit] = useState(PAGE);
  const [confirmClear, setConfirmClear] = useState(false);
  const [saving, setSaving] = useState<ClosedEntry[] | null>(null);
  const [status, setStatus] = useState('');

  const reload = useCallback(async () => {
    try {
      setEntries(await loadHistory());
    } catch {
      setEntries([]);
    }
  }, []);

  useEffect(() => {
    void reload();
    return onLocalKeys([HISTORY_KEY], () => void reload());
  }, [reload]);

  // Forget selections of entries that no longer exist.
  useEffect(() => {
    if (!entries) return;
    setSelected((sel) => {
      const ids = new Set(entries.map((e) => e.id));
      const next = new Set([...sel].filter((id) => ids.has(id)));
      return next.size === sel.size ? sel : next;
    });
  }, [entries]);

  const filtered = useMemo(() => filterClosed(entries ?? [], range, query), [entries, range, query]);
  const shown = filtered.slice(0, limit);
  const days = useMemo(() => groupByDay(shown), [shown]);
  const selectedEntries = (entries ?? []).filter((e) => selected.has(e.id));

  useEffect(() => setLimit(PAGE), [range, query]);

  const toggle = (id: Id, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const setMany = (ids: Id[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      for (const id of ids) {
        if (on) n.add(id);
        else n.delete(id);
      }
      return n;
    });

  async function reopen(list: ClosedEntry[]) {
    const ok = list.filter((e) => isRestorable(e.url));
    let opened = 0;
    for (const [i, e] of ok.entries()) {
      try {
        await chrome.tabs.create({ url: e.url, active: ok.length === 1 || i === ok.length - 1 ? !settings.restoreInBackground : false });
        opened++;
      } catch (err) {
        console.warn('Tabula Rasa: could not reopen', e.url, err);
      }
    }
    const failed = list.length - opened;
    const msg = plural(opened, 'cvReopenedOne', 'Reopened 1 tab', 'cvReopenedMany', 'Reopened $1 tabs');
    setStatus(msg);
    if (failed) toast(t('cvReopenFailed', '$1 tabs couldn’t be opened.', [failed]), { kind: 'error' });
  }

  async function remove(list: ClosedEntry[]) {
    if (!list.length) return;
    await removeHistory(list.map((e) => e.id));
    setMany(
      list.map((e) => e.id),
      false,
    );
    await reload();
    const msg = plural(list.length, 'cvDeletedOne', 'Deleted 1 entry from history', 'cvDeletedMany', 'Deleted $1 entries from history');
    toast(msg, {
      onUndo: () =>
        void addHistory(list)
          .then(reload)
          .catch(() => toast(t('cvUndoFailed', 'Couldn’t bring those entries back.'), { kind: 'error' })),
    });
  }

  async function clearAll(ok: boolean) {
    setConfirmClear(false);
    if (!ok) return;
    await clearHistory();
    setSelected(new Set());
    await reload();
    setStatus(t('cvCleared', 'History cleared'));
  }

  const total = entries?.length ?? 0;
  const ranges: { id: ClosedRange; label: string }[] = [
    { id: 'today', label: t('cvRangeToday', 'Today') },
    { id: 'yesterday', label: t('cvRangeYesterday', 'Yesterday') },
    { id: '7', label: t('cvRange7', 'Last 7 days') },
    { id: '30', label: t('cvRange30', 'Last 30 days') },
    { id: 'all', label: t('cvRangeAll', 'All') },
  ];

  return (
    <section className="v-view v-closed" aria-labelledby="cv-title">
      <header className="v-head">
        <div>
          <h1 id="cv-title" className="v-title">
            {t('cvTitle', 'Recently closed')}
          </h1>
          <p className="v-sub">
            {settings.historyEnabled
              ? t('cvSub', 'Tabs you closed in the browser, kept for $1 days. Saving tabs with Tabula Rasa doesn’t add them here.', [settings.historyDays])
              : t('cvOff', 'Closed-tab history is turned off. Turn it on in Settings to start recording.')}
          </p>
        </div>
        <button type="button" className="btn btn-danger" disabled={!total} onClick={() => setConfirmClear(true)}>
          <Icon name="trash" /> {t('cvClearAll', 'Clear all')}
        </button>
      </header>

      <div className="v-toolbar">
        <label className="v-search">
          <span className="vh">{t('cvSearchLabel', 'Search recently closed tabs')}</span>
          <Icon name="search" />
          <input
            type="search"
            value={query}
            placeholder={t('cvSearchPh', 'Search closed tabs…')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && query && (e.stopPropagation(), setQuery(''))}
          />
        </label>
        <div className="v-seg" role="radiogroup" aria-label={t('cvRangeLabel', 'Show entries from')}>
          {ranges.map((r) => (
            <button
              key={r.id}
              type="button"
              role="radio"
              aria-checked={range === r.id}
              className={'v-seg-btn' + (range === r.id ? ' on' : '')}
              onClick={() => setRange(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {selected.size > 0 && (
        <div className="v-selbar" role="toolbar" aria-label={t('cvSelActions', 'Actions for selected entries')}>
          <strong>{plural(selected.size, 'cvSelOne', '1 selected', 'cvSelMany', '$1 selected')}</strong>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => void reopen(selectedEntries)}>
            <Icon name="restore" /> {t('cvReopen', 'Reopen')}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setSaving(selectedEntries)}>
            <Icon name="save" /> {t('cvSaveGroup', 'Save to a new group')}
          </button>
          <button type="button" className="btn btn-sm btn-danger" onClick={() => void remove(selectedEntries)}>
            <Icon name="trash" /> {t('cvDelete', 'Delete')}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setSelected(new Set())}>
            {t('cvClearSel', 'Clear selection')}
          </button>
        </div>
      )}

      <p className="vh" role="status" aria-live="polite">
        {status}
      </p>

      {entries === null ? (
        <p className="v-empty">{t('cvLoading', 'Loading…')}</p>
      ) : !filtered.length ? (
        <p className="v-empty">
          {total ? t('cvNoMatch', 'No closed tabs match.') : t('cvEmpty', 'Nothing here yet. Tabs you close will show up here.')}
        </p>
      ) : (
        <>
          <p className="v-count" aria-live="polite">
            {filtered.length === total
              ? plural(total, 'cvCountOne', '1 closed tab', 'cvCountMany', '$1 closed tabs')
              : t('cvCountOf', '$1 of $2 closed tabs', [filtered.length, total])}
          </p>
          {days.map(({ day, entries: list }) => {
            const ids = list.map((e) => e.id);
            const all = ids.every((id) => selected.has(id));
            const some = !all && ids.some((id) => selected.has(id));
            const label = dayLabel(day);
            return (
              <section key={day} className="v-day" aria-label={label}>
                <h2 className="v-day-head">
                  <input
                    type="checkbox"
                    checked={all}
                    ref={(el) => {
                      if (el) el.indeterminate = some;
                    }}
                    onChange={(e) => setMany(ids, e.target.checked)}
                    aria-label={t('cvSelectDay', 'Select all from $1', [label])}
                  />
                  <span>{label}</span>
                  <span className="v-day-count">{list.length}</span>
                  <button type="button" className="btn btn-sm v-day-act" onClick={() => void reopen(list)}>
                    {t('cvReopenDay', 'Reopen all')}
                  </button>
                </h2>
                <ul className="v-rows">
                  {list.map((e) => (
                    <li key={e.id} className={'v-row' + (selected.has(e.id) ? ' sel' : '')}>
                      <input
                        type="checkbox"
                        checked={selected.has(e.id)}
                        onChange={(ev) => toggle(e.id, ev.target.checked)}
                        aria-label={t('cvSelectEntry', 'Select $1', [e.title])}
                      />
                      <Favicon url={e.url} show={settings.showFavicons} />
                      <button
                        type="button"
                        className="v-row-main"
                        title={e.url}
                        onClick={() => void reopen([e])}
                        aria-label={t('cvReopenEntry', 'Reopen $1', [e.title])}
                      >
                        <span className="v-row-title">{e.title}</span>
                        <span className="v-row-sub">{hostOf(e.url)}</span>
                      </button>
                      <time className="v-row-time" dateTime={new Date(e.closedAt).toISOString()}>
                        {formatTime(e.closedAt)}
                      </time>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => setSaving([e])}
                        aria-label={t('cvSaveEntry', 'Save $1 to a new group', [e.title])}
                        title={t('cvSaveGroup', 'Save to a new group')}
                      >
                        <Icon name="save" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        onClick={() => void remove([e])}
                        aria-label={t('cvDeleteEntry', 'Delete $1 from history', [e.title])}
                        title={t('cvDelete', 'Delete')}
                      >
                        <Icon name="x" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          {filtered.length > shown.length && (
            <button type="button" className="btn v-more" onClick={() => setLimit((n) => n + PAGE)}>
              {t('cvShowMore', 'Show more ($1 left)', [filtered.length - shown.length])}
            </button>
          )}
        </>
      )}

      {confirmClear && (
        <ConfirmDialog
          title={t('cvClearTitle', 'Clear all history?')}
          message={t('cvClearMsg', 'This removes all $1 recently closed tabs. It can’t be undone. Your saved groups aren’t affected.', [total])}
          confirmLabel={t('cvClearConfirm', 'Clear history')}
          danger
          onResult={(ok) => void clearAll(ok)}
        />
      )}

      {saving && (
        <SaveDialog
          entries={saving}
          folders={folderOptions(state)}
          onClose={() => setSaving(null)}
          onSave={async (title, folderId) => {
            const tabs: SavedTab[] = saving.map((e) => ({ id: newId(), url: e.url, title: e.title || e.url, ...(e.favIconUrl ? { favIconUrl: e.favIconUrl } : {}) }));
            const id = newId();
            const ok = await actions.run(
              plural(tabs.length, 'cvOpSaveOne', 'Save 1 closed tab', 'cvOpSaveMany', 'Save $1 closed tabs'),
              (s) => createGroup(s, { id, title, folderId, tabs }),
            );
            if (ok) {
              setSaving(null);
              setSelected(new Set());
              setStatus(t('cvSavedTo', 'Saved to “$1”', [title]));
            }
          }}
        />
      )}
    </section>
  );
}

function SaveDialog({
  entries,
  folders,
  onClose,
  onSave,
}: {
  entries: ClosedEntry[];
  folders: { id: Id; label: string; depth: number }[];
  onClose: () => void;
  onSave: (title: string, folderId: Id | null) => void | Promise<void>;
}) {
  const [title, setTitle] = useState(() => defaultGroupTitle(new Date()));
  const [folder, setFolder] = useState<string>('');
  const submit = () => void onSave(title.trim() || defaultGroupTitle(new Date()), folder || null);
  return (
    <Dialog
      title={plural(entries.length, 'cvSaveTitleOne', 'Save 1 tab to a new group', 'cvSaveTitleMany', 'Save $1 tabs to a new group')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel', 'Cancel')}
          </button>
          <button type="button" className="btn btn-primary" onClick={submit}>
            {t('cvSaveConfirm', 'Save group')}
          </button>
        </>
      }
    >
      <form
        className="v-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="v-field">
          <span className="v-label">{t('cvGroupName', 'Group name')}</span>
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="v-field">
          <span className="v-label">{t('cvFolder', 'Folder')}</span>
          <select value={folder} onChange={(e) => setFolder(e.target.value)}>
            <option value="">{t('cvNoFolder', 'No folder (unfiled)')}</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {indentLabel(f.label, f.depth)}
              </option>
            ))}
          </select>
        </label>
      </form>
    </Dialog>
  );
}
