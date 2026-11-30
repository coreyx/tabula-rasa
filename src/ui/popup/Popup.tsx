/** Toolbar popup (REQ-17.0.3): save actions, quick search over saved tabs, starred items, open dashboard / side panel. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Group, Id, SavedTab } from '../../core/model';
import { openSavedTab, restoreGroup } from '../../core/restore';
import { searchTabs } from '../../core/search';
import { getStore, type Store } from '../../core/store';
import { Icon } from '../components/Icon';
import { useLibrary, useSettings } from '../hooks';
import { plural, t } from '../i18n';
import { Favicon } from '../library/Favicon';
import '../styles/views.css';

export type PopupSaveMode = 'tab' | 'selected' | 'all' | 'all-except' | 'left' | 'right' | 'group' | 'window' | 'all-windows';

interface SaveResponse {
  ok?: boolean;
  groupIds?: Id[];
  error?: string;
}

export function Popup({ store: given }: { store?: Store }) {
  const store = useMemo(() => given ?? getStore(), [given]);
  const [loaded, setLoaded] = useState(store.isLoaded);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (store.isLoaded) return;
    let alive = true;
    store.load().then(
      () => alive && setLoaded(true),
      () => alive && setLoadError(true),
    );
    return () => {
      alive = false;
    };
  }, [store]);

  return (
    <div className="standalone v-popup">
      <PopupHeader />
      <SaveActions />
      {loadError ? (
        <p className="v-error" role="alert">
          {t('ppLoadError', 'Couldn’t load your saved tabs.')}
        </p>
      ) : loaded ? (
        <Library store={store} />
      ) : (
        <p className="v-muted pp-pad">{t('ppLoading', 'Loading…')}</p>
      )}
    </div>
  );
}

function PopupHeader() {
  const [windowId, setWindowId] = useState<number | undefined>();
  useEffect(() => {
    void Promise.resolve()
      .then(() => chrome.windows.getCurrent())
      .then((w) => setWindowId(w?.id))
      .catch(() => undefined);
  }, []);

  const openDashboard = async () => {
    try {
      await chrome.runtime.sendMessage({ type: 'openDashboard' });
    } catch {
      await chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
    }
    window.close();
  };
  const openSidePanel = () => {
    // Called straight from the click: Chrome only opens the side panel during a user gesture.
    const p = windowId !== undefined ? chrome.sidePanel.open({ windowId }) : undefined;
    void Promise.resolve(p)
      .then(() => window.close())
      .catch((e) => console.warn('Tabula Rasa: could not open the side panel', e));
  };

  return (
    <header className="pp-head">
      <span className="pp-logo">{t('ppName', 'Tabula Rasa')}</span>
      <span className="pp-head-btns">
        <button type="button" className="icon-btn" onClick={openSidePanel} aria-label={t('ppSidePanel', 'Open side panel')} title={t('ppSidePanel', 'Open side panel')}>
          <Icon name="panel" />
        </button>
        <button type="button" className="icon-btn" onClick={() => void openDashboard()} aria-label={t('ppDashboard', 'Open dashboard')} title={t('ppDashboard', 'Open dashboard')}>
          <Icon name="external" />
        </button>
      </span>
    </header>
  );
}

function SaveActions() {
  const [status, setStatus] = useState<{ kind: 'info' | 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (mode: PopupSaveMode) => {
    setBusy(true);
    setStatus({ kind: 'info', text: t('ppSaving', 'Saving…') });
    try {
      let tabId: number | undefined;
      try {
        const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
        tabId = active?.id;
      } catch {
        /* the service worker falls back to the active tab */
      }
      const msg: { type: 'save'; mode: PopupSaveMode; tabId?: number } = { type: 'save', mode };
      if (tabId !== undefined) msg.tabId = tabId;
      const r = (await chrome.runtime.sendMessage(msg)) as SaveResponse | undefined;
      if (r && r.ok === false) setStatus({ kind: 'error', text: t('ppSaveFailed', 'Couldn’t save: $1', [r.error ?? t('ppUnknown', 'unknown error')]) });
      else if (r?.groupIds && !r.groupIds.length) setStatus({ kind: 'info', text: t('ppNothing', 'There were no tabs to save.') });
      else setStatus({ kind: 'ok', text: t('ppSaved', 'Saved.') });
    } catch (e) {
      setStatus({ kind: 'error', text: t('ppSaveFailed', 'Couldn’t save: $1', [e instanceof Error ? e.message : String(e)]) });
    } finally {
      setBusy(false);
    }
  };

  const more: { mode: PopupSaveMode; label: string }[] = [
    { mode: 'selected', label: t('ppSaveSelected', 'Selected tabs') },
    { mode: 'all-except', label: t('ppSaveExcept', 'All except this tab') },
    { mode: 'left', label: t('ppSaveLeft', 'Tabs to the left') },
    { mode: 'right', label: t('ppSaveRight', 'Tabs to the right') },
    { mode: 'group', label: t('ppSaveGroup', 'This tab group') },
  ];

  return (
    <section className="pp-save" aria-labelledby="pp-save-h">
      <h2 id="pp-save-h" className="vh">
        {t('ppSaveHead', 'Save tabs')}
      </h2>
      <button type="button" className="btn btn-primary pp-main" disabled={busy} onClick={() => void save('all')}>
        <Icon name="save" /> {t('ppSaveAll', 'Save all tabs')}
      </button>
      <div className="pp-grid">
        <button type="button" className="btn" disabled={busy} onClick={() => void save('tab')}>
          {t('ppSaveTab', 'This tab')}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void save('window')}>
          {t('ppSaveWindow', 'This window')}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void save('all-windows')}>
          {t('ppSaveAllWindows', 'All windows')}
        </button>
      </div>
      <details className="pp-more">
        <summary>{t('ppMore', 'More ways to save')}</summary>
        <div className="pp-grid">
          {more.map((m) => (
            <button key={m.mode} type="button" className="btn btn-sm" disabled={busy} onClick={() => void save(m.mode)}>
              {m.label}
            </button>
          ))}
        </div>
      </details>
      <p className={'pp-status ' + (status?.kind ?? '')} role="status" aria-live="polite">
        {status?.text ?? ''}
      </p>
    </section>
  );
}

function Library({ store }: { store: Store }) {
  const state = useLibrary(store);
  const [settings] = useSettings();
  const [query, setQuery] = useState('');
  const [note, setNote] = useState('');
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const hits = useMemo(() => (query.trim() ? searchTabs(state, query, 8) : []), [state, query]);
  const starred = useMemo(() => {
    const groups: Group[] = [];
    const tabs: { tab: SavedTab; group: Group }[] = [];
    const all = Object.values(state.groups).sort((a, b) => b.updatedAt - a.updatedAt);
    for (const g of all) {
      if (g.starred) groups.push(g);
      for (const tab of g.tabs) if (tab.starred) tabs.push({ tab, group: g });
    }
    return { groups: groups.slice(0, 4), tabs: tabs.slice(0, 6) };
  }, [state]);
  const totalTabs = useMemo(() => Object.values(state.groups).reduce((n, g) => n + g.tabs.length, 0), [state]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === '/' && document.activeElement !== inputRef.current) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const open = async (tabId: Id, e?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => {
    const keep = !settings.removeAfterRestore || !!(e && (e.shiftKey || e.ctrlKey || e.metaKey));
    const r = await openSavedTab(store, tabId, { keep, background: !!(e && (e.ctrlKey || e.metaKey)) });
    setNote(r.opened ? t('ppOpened', 'Opened.') : t('ppOpenFailed', 'That tab couldn’t be opened.'));
  };
  const restore = async (g: Group) => {
    const r = await restoreGroup(store, g.id, {
      where: settings.restoreWhere,
      background: settings.restoreInBackground,
      nativeGroups: settings.restoreNativeGroups,
      removeAfter: settings.removeAfterRestore,
    });
    setNote(plural(r.opened.length, 'ppRestoredOne', 'Opened 1 tab.', 'ppRestoredMany', 'Opened $1 tabs.'));
  };

  const focusItem = (dir: 1 | -1, from: Element | null) => {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>('.pp-item') ?? [])];
    if (!items.length) return;
    const i = from ? items.indexOf(from as HTMLElement) : -1;
    const next = i + dir;
    if (next < 0) inputRef.current?.focus();
    else items[Math.min(next, items.length - 1)].focus();
  };
  const onInputKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusItem(1, null);
    } else if (e.key === 'Enter' && hits[0]) {
      e.preventDefault();
      void open(hits[0].tab.id, e);
    } else if (e.key === 'Escape' && query) {
      e.preventDefault();
      setQuery('');
    }
  };
  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      focusItem(e.key === 'ArrowDown' ? 1 : -1, document.activeElement);
    }
  };

  const tabButton = (tab: SavedTab, group: Group) => (
    <li key={tab.id}>
      <button type="button" className="pp-item" title={tab.url} onClick={(e) => void open(tab.id, e)}>
        <Favicon url={tab.url} show={settings.showFavicons} />
        <span className="pp-item-text">
          <span className="pp-item-title">{tab.title || tab.url}</span>
          <span className="pp-item-sub">{group.title || t('ppUntitled', 'Untitled group')}</span>
        </span>
      </button>
    </li>
  );

  return (
    <section className="pp-lib" aria-labelledby="pp-lib-h">
      <h2 id="pp-lib-h" className="vh">
        {t('ppFind', 'Find a saved tab')}
      </h2>
      <label className="v-search pp-search">
        <span className="vh">{t('ppSearchLabel', 'Search saved tabs')}</span>
        <Icon name="search" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          autoFocus
          placeholder={plural(totalTabs, 'ppSearchPhOne', 'Search 1 saved tab…', 'ppSearchPhMany', 'Search $1 saved tabs…')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onInputKey}
        />
      </label>
      <p className="vh" role="status" aria-live="polite">
        {query.trim() ? plural(hits.length, 'ppHitsOne', '1 result', 'ppHitsMany', '$1 results') : ''} {note}
      </p>
      {query.trim() ? (
        hits.length ? (
          <ul className="pp-list" ref={listRef} onKeyDown={onListKey} aria-label={t('ppResults', 'Search results')}>
            {hits.map((h) => tabButton(h.tab, h.group))}
          </ul>
        ) : (
          <p className="v-muted pp-pad">{t('ppNoHits', 'No saved tabs match.')}</p>
        )
      ) : starred.groups.length || starred.tabs.length ? (
        <div>
          <h3 className="pp-sub-h">
            <Icon name="star" filled /> {t('ppStarred', 'Starred')}
          </h3>
          <ul className="pp-list" ref={listRef} onKeyDown={onListKey} aria-label={t('ppStarred', 'Starred')}>
            {starred.groups.map((g) => (
              <li key={g.id}>
                <button type="button" className="pp-item" onClick={() => void restore(g)}>
                  <Icon name="layers" />
                  <span className="pp-item-text">
                    <span className="pp-item-title">{g.title || t('ppUntitled', 'Untitled group')}</span>
                    <span className="pp-item-sub">{t('ppRestoreGroup', 'Restore $1', [plural(g.tabs.length, 'ppTabOne', '1 tab', 'ppTabMany', '$1 tabs')])}</span>
                  </span>
                </button>
              </li>
            ))}
            {starred.tabs.map(({ tab, group }) => tabButton(tab, group))}
          </ul>
        </div>
      ) : (
        <p className="v-muted pp-pad">
          {totalTabs
            ? t('ppStarHint', 'Star groups or tabs in Tabula Rasa to see them here.')
            : t('ppEmpty', 'Nothing saved yet. Save your tabs to clear your browser.')}
        </p>
      )}
    </section>
  );
}
