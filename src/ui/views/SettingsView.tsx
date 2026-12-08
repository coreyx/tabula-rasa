/**
 * Settings (REQ-22): every setting from core/settings.ts in sections with a section list and a case- and
 * accent-insensitive search; tags (REQ-18), auto-sort rules (REQ-19), excluded sites and keyboard shortcuts.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { newId, type Id, type Tag } from '../../core/model';
import { isValidRule, loadRules, RULES_KEY, saveRules, type AutoSortRule, type RuleMatch } from '../../core/rules';
import { foldText } from '../../core/search';
import { normalizeSite, type Settings } from '../../core/settings';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toast';
import { useSettings } from '../hooks';
import { plural, t } from '../i18n';
import { useActions } from '../library/actions';
import { useLib } from '../library/context';
import { folderOptions, indentLabel, onLocalKeys, requestPermission } from './util';
import '../styles/views.css';
import { Checkbox } from '../components/Checkbox';
import { Button, buttonClass, IconButton } from '../components/Button';
import { NumberSetting } from '../components/NumberSetting';
import { AgentAccessSection } from './AgentAccessSection';
import { BUILT_WITH_URL, PROJECT_URL, SUPPORT_URL } from '../links';

type SetFn = (patch: Partial<Settings>) => void;
type SectionId = 'saving' | 'restoring' | 'history' | 'backups' | 'agent' | 'appearance' | 'general' | 'sites' | 'tags' | 'rules' | 'shortcuts' | 'about';

interface Row {
  key: string;
  label: string;
  /** Extra words the search should find (hint text, option names). */
  keywords?: string;
  render: () => ReactNode;
}

/** True when every word of the query occurs in the text (case- and accent-insensitive). */
export function matchesSearch(query: string, text: string): boolean {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = foldText(text);
  return words.every((w) => hay.includes(w));
}

// ---------------- Controls ----------------

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="v-setting">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v)} aria-describedby={hint ? id + '-h' : undefined} />
      <div>
        <label htmlFor={id} className="v-setting-label">
          {label}
        </label>
        {hint && (
          <p id={id + '-h'} className="v-sub">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

function Choice<T extends string>({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint?: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <div className="v-setting v-setting-col">
      <label htmlFor={id} className="v-setting-label">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)} aria-describedby={hint ? id + '-h' : undefined}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && (
        <p id={id + '-h'} className="v-sub">
          {hint}
        </p>
      )}
    </div>
  );
}

/**
 * Says whether Chrome lets the extension see incognito tabs. Saving incognito tabs does nothing without "Allow in
 * incognito", and only Chrome's extensions page can turn that on, so the line points there. Shows nothing until the
 * answer is known, and nothing if Chrome can't say.
 */
function IncognitoAccessStatus() {
  const [allowed, setAllowed] = useState<boolean | undefined>();
  useEffect(() => {
    let live = true;
    void Promise.resolve()
      .then(() => chrome.extension.isAllowedIncognitoAccess())
      .then((v) => live && setAllowed(v))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (allowed === undefined) return null;
  return (
    <p className={'v-sub' + (allowed ? '' : ' v-warn')} role="status">
      {allowed
        ? t('seIncogOn', 'Allowed in incognito.')
        : t('seIncogBlocked', 'Allow in incognito is off for Tabula Rasa, so this has no effect. Turn it on at chrome://extensions.')}
    </p>
  );
}

// ---------------- About ----------------

/** The version, the project link and an optional way to support the work. Nothing here is required or unlocks anything. */
function About() {
  let version = '';
  try {
    version = chrome.runtime.getManifest().version;
  } catch {
    /* not in an extension */
  }
  return (
    <div className="v-about">
      <p>
        {t('seAboutText', 'Tabula Rasa is free and open source.')}
        {version && ' ' + t('seAboutVersion', 'Version $1.', [version])}
      </p>
      <p>
        <a href={PROJECT_URL} target="_blank" rel="noreferrer">
          {t('seAboutProject', 'Source code and issues')}
        </a>
      </p>
      <p>
        <a href={BUILT_WITH_URL} target="_blank" rel="noreferrer">
          {t('seAboutBuiltWith', 'Built with SpecDevShip')}
        </a>
      </p>
      <p>{t('seSupportText', 'If it saves you time, you can help keep it going. It is entirely optional.')}</p>
      <p>
        <a className={buttonClass('default', 'sm')} href={SUPPORT_URL} target="_blank" rel="noreferrer">
          <Icon name="external" /> {t('seSupportLink', 'Support Tabula Rasa on Ko-fi')}
        </a>
      </p>
    </div>
  );
}

// ---------------- View ----------------

export function SettingsView() {
  const [s, set] = useSettings();
  const toast = useToast();
  const [query, setQuery] = useState('');

  const setBookmarks = async (on: boolean) => {
    if (on && !(await requestPermission('bookmarks'))) {
      toast(t('seBmDenied', 'The bookmark mirror needs permission to manage bookmarks.'), { kind: 'error' });
      return;
    }
    set({ bookmarkMirror: on });
  };
  const setFileBackups = async (v: Settings['fileBackups']) => {
    if (v !== 'off' && !(await requestPermission('downloads'))) {
      toast(t('seDlDenied', 'Backup files need permission to save files to Downloads.'), { kind: 'error' });
      return;
    }
    set({ fileBackups: v });
  };

  const sections: { id: SectionId; title: string; keywords?: string; rows?: Row[]; body?: () => ReactNode }[] = [
    { id: 'saving', title: t('seSaving', 'Saving'), rows: savingRows(s, set) },
    { id: 'restoring', title: t('seRestoring', 'Restoring'), rows: restoringRows(s, set) },
    { id: 'history', title: t('seHistory', 'Recently closed'), rows: historyRows(s, set) },
    { id: 'backups', title: t('seBackups', 'Backups'), rows: backupRows(s, set, setBookmarks, setFileBackups) },
    {
      id: 'agent',
      title: t('agTitle', 'Agent access'),
      keywords: t('agKw', 'agent ai mcp connector local assistant automation log restore'),
      body: () => <AgentAccessSection />,
    },
    { id: 'appearance', title: t('seAppearance', 'Appearance'), rows: appearanceRows(s, set) },
    { id: 'general', title: t('seGeneral', 'General'), rows: generalRows(s, set) },
    {
      id: 'sites',
      title: t('seSites', 'Excluded sites'),
      keywords: t('seSitesKw', 'never save block exclude domain website'),
      body: () => <ExcludedSites sites={s.excludedSites} onChange={(excludedSites) => set({ excludedSites })} />,
    },
    { id: 'tags', title: t('seTags', 'Tags'), keywords: t('seTagsKw', 'tag label colour color rename delete create'), body: () => <TagsEditor /> },
    {
      id: 'rules',
      title: t('seRules', 'Auto-sort rules'),
      keywords: t('seRulesKw', 'rules auto sort file folder domain regex automatic'),
      body: () => <RulesEditor />,
    },
    {
      id: 'shortcuts',
      title: t('seShortcuts', 'Keyboard shortcuts'),
      keywords: t('seShortcutsKw', 'keys keyboard hotkey shortcut command'),
      body: () => <Shortcuts />,
    },
    {
      id: 'about',
      title: t('seAbout', 'About'),
      keywords: t('seAboutKw', 'about version support donate donation ko-fi tip project source github issues specdevship'),
      body: () => <About />,
    },
  ];

  const visible = sections
    .map((sec) => {
      if (!query.trim()) return { sec, rows: sec.rows };
      const secHit = matchesSearch(query, sec.title + ' ' + (sec.keywords ?? ''));
      if (sec.rows) {
        const rows = secHit ? sec.rows : sec.rows.filter((r) => matchesSearch(query, r.label + ' ' + (r.keywords ?? '')));
        return rows.length ? { sec, rows } : null;
      }
      return secHit ? { sec, rows: undefined } : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x);

  const jump = (id: SectionId) => {
    const el = document.getElementById('se-' + id);
    el?.scrollIntoView?.({ block: 'start' });
    el?.querySelector<HTMLElement>('h2')?.focus();
  };

  return (
    <section className="v-view v-settings" aria-labelledby="se-title">
      <header className="v-head">
        <div>
          <h1 id="se-title" className="v-title">
            {t('seTitle', 'Settings')}
          </h1>
          <p className="v-sub">{t('seSub', 'Changes apply right away and in every open Tabula Rasa page.')}</p>
        </div>
      </header>
      <div className="v-settings-layout">
        <nav className="v-secnav" aria-label={t('seSections', 'Settings sections')}>
          <label className="v-search">
            <span className="vh">{t('seSearchLabel', 'Search settings')}</span>
            <Icon name="search" />
            <input
              type="search"
              value={query}
              placeholder={t('seSearchPh', 'Search settings…')}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && query && (e.stopPropagation(), setQuery(''))}
            />
          </label>
          <ul>
            {visible.map(({ sec }) => (
              <li key={sec.id}>
                <button type="button" className="v-secnav-btn" onClick={() => jump(sec.id)}>
                  {sec.title}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="v-settings-body">
          <p className="vh" role="status" aria-live="polite">
            {query.trim() ? plural(visible.length, 'seFoundOne', '1 section matches', 'seFoundMany', '$1 sections match') : ''}
          </p>
          {!visible.length && <p className="v-empty">{t('seNoMatch', 'No settings match “$1”.', [query])}</p>}
          {visible.map(({ sec, rows }) => (
            <section key={sec.id} id={'se-' + sec.id} className="v-card" aria-labelledby={'se-h-' + sec.id}>
              <h2 id={'se-h-' + sec.id} className="v-card-title" tabIndex={-1}>
                {sec.title}
              </h2>
              {rows ? (
                <div className="v-settings-rows">
                  {rows.map((r) => (
                    <div key={r.key}>{r.render()}</div>
                  ))}
                </div>
              ) : (
                sec.body?.()
              )}
            </section>
          ))}
        </div>
      </div>
    </section>
  );
}

// ---------------- Rows per section ----------------

function savingRows(s: Settings, set: SetFn): Row[] {
  const toolbar = [
    { value: 'save' as const, label: t('seToolbarSave', 'Save all tabs in the window') },
    { value: 'dashboard' as const, label: t('seToolbarDash', 'Just open Tabula Rasa') },
    { value: 'popup' as const, label: t('seToolbarPopup', 'Show a menu with save options') },
  ];
  const rows: [keyof Settings, string, string | undefined][] = [
    ['closeOnSave', t('seCloseOnSave', 'Close tabs after saving them'), undefined],
    ['groupByWindow', t('seGroupByWindow', 'Save each window as its own group'), t('seGroupByWindowH', 'When a save takes tabs from several windows, each window becomes its own group.')],
    ['includePinned', t('seIncludePinned', 'Include pinned tabs'), t('seIncludePinnedH', 'Saving a whole window always includes them.')],
    ['includeGrouped', t('seIncludeGrouped', 'Include tabs in tab groups'), t('seIncludeGroupedH', 'Tab group names and colours are saved too.')],
    ['rejectDuplicates', t('seRejectDup', 'Don’t save a tab that is already saved'), undefined],
    ['saveInBackground', t('seSaveBg', 'Stay on the current page after saving'), t('seSaveBgH', 'Otherwise Tabula Rasa opens to show what you saved.')],
    ['showSaveNotification', t('seSaveNotif', 'Show a notification after saving'), undefined],
    ['showContextMenus', t('seMenus', 'Add Tabula Rasa to the right-click menu'), undefined],
  ];
  const incognito = [
    { value: 'off' as const, label: t('seIncogOff', 'No') },
    { value: 'ask' as const, label: t('seIncogAsk', 'Yes, and ask every time') },
    { value: 'auto' as const, label: t('seIncogAuto', 'Yes, automatically') },
  ];
  const incognitoLabel = t('seIncog', 'Include incognito tabs when saving');
  const incognitoHint = t('seIncogH', 'These tabs are stored permanently in your library, backups and exports. Only saves you start yourself include them.');
  return [
    {
      key: 'toolbarAction',
      label: t('seToolbar', 'When I click the toolbar button'),
      keywords: toolbar.map((o) => o.label).join(' '),
      render: () => <Choice label={t('seToolbar', 'When I click the toolbar button')} value={s.toolbarAction} options={toolbar} onChange={(v) => set({ toolbarAction: v })} />,
    },
    ...rows.map(([key, label, hint]) => toggleRow(s, set, key, label, hint)),
    {
      key: 'incognitoSaving',
      label: incognitoLabel,
      keywords: [...incognito.map((o) => o.label), incognitoHint].join(' '),
      render: () => (
        <>
          <Choice label={incognitoLabel} hint={incognitoHint} value={s.incognitoSaving} options={incognito} onChange={(v) => set({ incognitoSaving: v })} />
          {s.incognitoSaving !== 'off' && <IncognitoAccessStatus />}
        </>
      ),
    },
  ];
}

function toggleRow(s: Settings, set: SetFn, key: keyof Settings, label: string, hint?: string): Row {
  return {
    key,
    label,
    keywords: hint,
    render: () => <Toggle label={label} hint={hint} checked={!!s[key]} onChange={(v) => set({ [key]: v } as Partial<Settings>)} />,
  };
}

function restoringRows(s: Settings, set: SetFn): Row[] {
  const where = [
    { value: 'smart' as const, label: t('seWhereSmart', 'This window, or a new one if Tabula Rasa is the only tab') },
    { value: 'current' as const, label: t('seWhereCurrent', 'Always this window') },
    { value: 'new' as const, label: t('seWhereNew', 'Always a new window') },
  ];
  return [
    toggleRow(s, set, 'removeAfterRestore', t('seRemoveAfter', 'Remove tabs from the list when I open them'), t('seRemoveAfterH', 'Locked groups are always kept. Shift-click to keep a tab once.')),
    {
      key: 'restoreWhere',
      label: t('seWhere', 'Open restored groups in'),
      keywords: where.map((o) => o.label).join(' '),
      render: () => <Choice label={t('seWhere', 'Open restored groups in')} value={s.restoreWhere} options={where} onChange={(v) => set({ restoreWhere: v })} />,
    },
    toggleRow(s, set, 'restoreInBackground', t('seRestoreBg', 'Open restored tabs in the background')),
    toggleRow(s, set, 'restoreNativeGroups', t('seRestoreGroups', 'Recreate tab groups when restoring')),
  ];
}

function historyRows(s: Settings, set: SetFn): Row[] {
  return [
    toggleRow(s, set, 'historyEnabled', t('seHistoryOn', 'Keep a history of tabs I close'), t('seHistoryOnH', 'Stored only on this computer.')),
    {
      key: 'historyDays',
      label: t('seHistoryDays', 'Days to keep closed tabs'),
      render: () => <NumberSetting label={t('seHistoryDays', 'Days to keep closed tabs')} value={s.historyDays} min={1} max={365} onChange={(v) => set({ historyDays: v })} />,
    },
  ];
}

function backupRows(s: Settings, set: SetFn, setBookmarks: (on: boolean) => void, setFileBackups: (v: Settings['fileBackups']) => void): Row[] {
  const schedule = [
    { value: 'off' as const, label: t('seBackupOff', 'Never') },
    { value: 'daily' as const, label: t('seBackupDaily', 'Every day') },
    { value: 'weekly' as const, label: t('seBackupWeekly', 'Every week') },
  ];
  return [
    {
      key: 'snapshotLimit',
      label: t('seSnapLimit', 'Snapshots to keep'),
      keywords: t('seSnapKw', 'backup snapshot'),
      render: () => <NumberSetting label={t('seSnapLimit', 'Snapshots to keep')} value={s.snapshotLimit} min={1} max={200} onChange={(v) => set({ snapshotLimit: v })} />,
    },
    toggleRow(s, set, 'syncSafetyNet', t('seSyncNet', 'Sync safety net'), t('seSyncNetH', 'Keep a copy of your most recent groups in the browser’s sync storage.')),
    {
      key: 'bookmarkMirror',
      label: t('seBmMirror', 'Bookmark mirror'),
      keywords: t('seBmMirrorH', 'Mirror saved groups into a “Tabula Rasa” bookmarks folder. Asks for permission.'),
      render: () => (
        <Toggle
          label={t('seBmMirror', 'Bookmark mirror')}
          hint={t('seBmMirrorH', 'Mirror saved groups into a “Tabula Rasa” bookmarks folder. Asks for permission.')}
          checked={s.bookmarkMirror}
          onChange={(v) => void setBookmarks(v)}
        />
      ),
    },
    {
      key: 'fileBackups',
      label: t('seFileBackups', 'Save backup files to Downloads'),
      keywords: schedule.map((o) => o.label).join(' '),
      render: () => (
        <Choice
          label={t('seFileBackups', 'Save backup files to Downloads')}
          hint={t('seFileBackupsH', 'Asks for permission to save files.')}
          value={s.fileBackups}
          options={schedule}
          onChange={(v) => void setFileBackups(v)}
        />
      ),
    },
    {
      key: 'fileBackupsKeep',
      label: t('seFileKeep', 'Backup files to keep'),
      render: () => <NumberSetting label={t('seFileKeep', 'Backup files to keep')} value={s.fileBackupsKeep} min={1} max={100} onChange={(v) => set({ fileBackupsKeep: v })} />,
    },
    toggleRow(s, set, 'crashProtection', t('seCrash', 'Crash protection'), t('seCrashH', 'Remember open tabs every 5 minutes and offer them back after a crash.')),
    {
      key: 'backupsLink',
      label: t('seBackupsLink', 'Open the Backups page'),
      render: () => (
        <a className={buttonClass('default', 'sm')} href="#/backups">
          <Icon name="backup" /> {t('seBackupsLink', 'Open the Backups page')}
        </a>
      ),
    },
  ];
}

function appearanceRows(s: Settings, set: SetFn): Row[] {
  const theme = [
    { value: 'system' as const, label: t('seThemeSystem', 'Match my system') },
    { value: 'light' as const, label: t('seThemeLight', 'Light') },
    { value: 'dark' as const, label: t('seThemeDark', 'Dark') },
  ];
  const style = [
    { value: 'bold' as const, label: t('seStyleBold', 'Bold') },
    { value: 'minimal' as const, label: t('seStyleMinimal', 'Minimal') },
  ];
  const density = [
    { value: 'comfortable' as const, label: t('seDensityComfy', 'Comfortable') },
    { value: 'compact' as const, label: t('seDensityCompact', 'Compact') },
  ];
  const motion = [
    { value: 'system' as const, label: t('seMotionSystem', 'Match my system') },
    { value: 'on' as const, label: t('seMotionOn', 'Reduce motion') },
    { value: 'off' as const, label: t('seMotionOff', 'Full motion') },
  ];
  const groupSort = [
    { value: 'manual' as const, label: t('seSortManual', 'Manual (drag order)') },
    { value: 'newest' as const, label: t('seSortNewest', 'Newest first') },
    { value: 'oldest' as const, label: t('seSortOldest', 'Oldest first') },
    { value: 'title' as const, label: t('seSortTitle', 'Title') },
    { value: 'count' as const, label: t('seSortCount', 'Number of tabs') },
  ];
  const tabSort = [
    { value: 'manual' as const, label: t('seSortManual', 'Manual (drag order)') },
    { value: 'title' as const, label: t('seSortTitle', 'Title') },
    { value: 'domain' as const, label: t('seSortDomain', 'Site') },
  ];
  const choice = <K extends 'theme' | 'style' | 'density' | 'reduceMotion' | 'groupSort' | 'tabSort'>(
    key: K,
    label: string,
    options: { value: Settings[K]; label: string }[],
  ): Row => ({
    key,
    label,
    keywords: options.map((o) => o.label).join(' '),
    render: () => <Choice<Settings[K]> label={label} value={s[key]} options={options} onChange={(v) => set({ [key]: v } as Partial<Settings>)} />,
  });
  return [
    choice('theme', t('seTheme', 'Theme'), theme),
    choice('style', t('seStyle', 'Style'), style),
    choice('density', t('seDensity', 'Density'), density),
    choice('reduceMotion', t('seMotion', 'Animations'), motion),
    toggleRow(s, set, 'showFavicons', t('seFavicons', 'Show site icons')),
    toggleRow(s, set, 'showLivePanel', t('seLivePanel', 'Show the open tabs panel on the dashboard')),
    {
      key: 'sidebarWidth',
      label: t('seSidebarWidth', 'Sidebar width in pixels'),
      render: () => <NumberSetting label={t('seSidebarWidth', 'Sidebar width in pixels')} value={s.sidebarWidth} min={180} max={600} onChange={(v) => set({ sidebarWidth: v })} />,
    },
    choice('groupSort', t('seGroupSort', 'Sort groups by'), groupSort),
    choice('tabSort', t('seTabSort', 'Sort tabs in a group by'), tabSort),
  ];
}

function generalRows(s: Settings, set: SetFn): Row[] {
  const startup = [
    { value: 'saved' as const, label: t('seStartSaved', 'Saved tabs') },
    { value: 'starred' as const, label: t('seStartStarred', 'Starred') },
    { value: 'closed' as const, label: t('seStartClosed', 'Recently closed') },
  ];
  const languages = [
    { value: 'auto', label: t('seLangAuto', 'Same as the browser') },
    { value: 'en', label: t('seLangEn', 'English') },
  ];
  return [
    toggleRow(s, set, 'openDashboardOnStartup', t('seOpenOnStart', 'Open Tabula Rasa when the browser starts')),
    {
      key: 'startupTab',
      label: t('seStartTab', 'Page to show first'),
      keywords: startup.map((o) => o.label).join(' '),
      render: () => <Choice label={t('seStartTab', 'Page to show first')} value={s.startupTab} options={startup} onChange={(v) => set({ startupTab: v })} />,
    },
    toggleRow(s, set, 'showWhatsNew', t('seWhatsNew', 'Show what’s new after an update')),
    {
      key: 'language',
      label: t('seLanguage', 'Language'),
      keywords: t('seLangEn', 'English'),
      render: () => (
        <Choice
          label={t('seLanguage', 'Language')}
          hint={t('seLanguageH', 'English is the only language so far. Translations are welcome.')}
          value={s.language}
          options={languages.some((l) => l.value === s.language) ? languages : [...languages, { value: s.language, label: s.language }]}
          onChange={(v) => set({ language: v })}
        />
      ),
    },
    {
      key: 'welcome',
      label: t('seWelcome', 'Show the welcome tour again'),
      keywords: t('seWelcomeKw', 'onboarding introduction help'),
      render: () => (
        <Button size="sm" onClick={() => void chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') })}>
          <Icon name="help" /> {t('seWelcome', 'Show the welcome tour again')}
        </Button>
      ),
    },
  ];
}

// ---------------- Excluded sites ----------------

export function ExcludedSites({ sites, onChange }: { sites: string[]; onChange: (sites: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const id = useId();
  const add = () => {
    const site = normalizeSite(draft);
    if (!site) {
      setError(t('seSiteInvalid', 'Enter a site like example.com.'));
      return;
    }
    setError('');
    setDraft('');
    if (!sites.includes(site)) onChange([...sites, site].sort());
  };
  return (
    <div>
      <p className="v-sub">{t('seSitesHelp', 'Tabs from these sites (and their subdomains) are never saved by “save all” actions. Saving a single tab still works.')}</p>
      <form
        className="v-inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <label htmlFor={id} className="vh">
          {t('seSiteAddLabel', 'Site to exclude')}
        </label>
        <input
          id={id}
          type="text"
          value={draft}
          placeholder={t('seSitePh', 'example.com')}
          aria-invalid={!!error}
          aria-describedby={error ? id + '-e' : undefined}
          onChange={(e) => setDraft(e.target.value)}
        />
        <Button type="submit" size="sm">
          <Icon name="plus" /> {t('seSiteAdd', 'Add site')}
        </Button>
      </form>
      {error && (
        <p id={id + '-e'} className="v-error" role="alert">
          {error}
        </p>
      )}
      {sites.length ? (
        <ul className="v-chiplist" aria-label={t('seSites', 'Excluded sites')}>
          {sites.map((site) => (
            <li key={site} className="v-chip">
              <span>{site}</span>
              <IconButton
               
               
                aria-label={t('seSiteRemove', 'Stop excluding $1', [site])}
                onClick={() => onChange(sites.filter((x) => x !== site))}
              >
                <Icon name="x" size={14} />
              </IconButton>
            </li>
          ))}
        </ul>
      ) : (
        <p className="v-sub">{t('seNoSites', 'No sites excluded.')}</p>
      )}
    </div>
  );
}

// ---------------- Tags ----------------

const NEW_TAG_COLORS = ['#3b82f6', '#22c55e', '#a855f7', '#f97316', '#14b8a6', '#ef4444', '#eab308', '#ec4899'];

export function TagsEditor() {
  const { state } = useLib();
  const actions = useActions();
  const tags = useMemo(() => Object.values(state.tags).sort((a, b) => a.order - b.order), [state.tags]);
  const counts = useMemo(() => {
    const m = new Map<Id, number>();
    for (const g of Object.values(state.groups)) for (const id of g.tagIds) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [state.groups]);
  const [name, setName] = useState('');
  const [color, setColor] = useState(NEW_TAG_COLORS[tags.length % NEW_TAG_COLORS.length]);
  const [error, setError] = useState('');
  const nameId = useId();
  const colorId = useId();

  const create = async () => {
    const n = name.trim();
    if (!n) return setError(t('seTagEmpty', 'Enter a name for the tag.'));
    if (tags.some((x) => x.name.trim().toLowerCase() === n.toLowerCase())) return setError(t('seTagExists', 'A tag called “$1” already exists.', [n]));
    setError('');
    await actions.createTag(n, color);
    setName('');
    setColor(NEW_TAG_COLORS[(tags.length + 1) % NEW_TAG_COLORS.length]);
  };

  return (
    <div>
      <p className="v-sub">{t('seTagsHelp', 'Click a tag on the dashboard to show only groups with it. Deleting a tag removes it from its groups; you can undo that.')}</p>
      {tags.length ? (
        <ul className="v-tags">
          {tags.map((tag) => (
            <TagRow key={tag.id} tag={tag} count={counts.get(tag.id) ?? 0} taken={(n) => tags.some((x) => x.id !== tag.id && x.name.trim().toLowerCase() === n.toLowerCase())} />
          ))}
        </ul>
      ) : (
        <p className="v-sub">{t('seNoTags', 'No tags yet.')}</p>
      )}
      <form
        className="v-inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label htmlFor={colorId} className="vh">
          {t('seNewTagColor', 'New tag colour')}
        </label>
        <input id={colorId} type="color" className="v-color" value={color} onChange={(e) => setColor(e.target.value)} />
        <label htmlFor={nameId} className="vh">
          {t('seNewTagName', 'New tag name')}
        </label>
        <input
          id={nameId}
          type="text"
          value={name}
          placeholder={t('seNewTagPh', 'New tag name')}
          aria-invalid={!!error}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" size="sm">
          <Icon name="plus" /> {t('seAddTag', 'Add tag')}
        </Button>
      </form>
      {error && (
        <p className="v-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function TagRow({ tag, count, taken }: { tag: Tag; count: number; taken: (name: string) => boolean }) {
  const actions = useActions();
  const toast = useToast();
  const [name, setName] = useState(tag.name);
  const [color, setColor] = useState(tag.color);
  useEffect(() => setName(tag.name), [tag.name]);
  useEffect(() => setColor(tag.color), [tag.color]);
  const commitName = () => {
    const n = name.trim();
    if (!n || n === tag.name) return setName(tag.name);
    if (taken(n)) {
      toast(t('seTagExists', 'A tag called “$1” already exists.', [n]), { kind: 'error' });
      return setName(tag.name);
    }
    void actions.renameTag(tag.id, n);
  };
  const commitColor = () => {
    if (color !== tag.color && /^#[0-9a-f]{6}$/i.test(color)) void actions.recolorTag(tag.id, color);
  };
  return (
    <li className="v-tag">
      <input
        type="color"
        className="v-color"
        value={color}
        aria-label={t('seTagColor', 'Colour of $1', [tag.name])}
        onChange={(e) => setColor(e.target.value)}
        onBlur={commitColor}
      />
      <input
        type="text"
        value={name}
        aria-label={t('seTagName', 'Name of tag $1', [tag.name])}
        onChange={(e) => setName(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
          if (e.key === 'Escape') setName(tag.name);
        }}
      />
      <span className="v-chip-preview" style={{ background: color }} aria-hidden="true">
        {name || tag.name}
      </span>
      <span className="v-muted">{plural(count, 'seTagGroupOne', '1 group', 'seTagGroupMany', '$1 groups')}</span>
      <IconButton danger aria-label={t('seTagDelete', 'Delete tag $1', [tag.name])} onClick={() => void actions.deleteTag(tag.id)}>
        <Icon name="trash" />
      </IconButton>
    </li>
  );
}

// ---------------- Auto-sort rules ----------------

/** Problem with a rule, or null when it is ready to use. */
export function ruleProblem(rule: AutoSortRule, folderExists: (id: Id) => boolean): string | null {
  if (!rule.pattern.trim()) return t('seRuleNoPattern', 'Enter what to match.');
  if (rule.match === 'regex') {
    try {
      new RegExp(rule.pattern, 'i');
    } catch {
      return t('seRuleBadRegex', 'This isn’t a valid regular expression.');
    }
  }
  if (!rule.folderId || !folderExists(rule.folderId)) return t('seRuleNoFolder', 'Choose a folder.');
  return null;
}

export function RulesEditor() {
  const { state } = useLib();
  const [rules, setRules] = useState<AutoSortRule[] | null>(null);
  const mine = useRef<string | null>(null);
  const folders = useMemo(() => folderOptions(state), [state]);
  const tags = useMemo(() => Object.values(state.tags).sort((a, b) => a.order - b.order), [state.tags]);

  useEffect(() => {
    let alive = true;
    const load = () =>
      void loadRules().then((r) => {
        // Ignore the echo of our own write so typing is not interrupted.
        if (alive && JSON.stringify(r) !== mine.current) setRules(r);
      });
    load();
    const off = onLocalKeys([RULES_KEY], load);
    return () => {
      alive = false;
      off();
    };
  }, []);

  const update = (next: AutoSortRule[]) => {
    setRules(next);
    const valid = next.filter(isValidRule);
    mine.current = JSON.stringify(valid);
    void saveRules(valid);
  };
  const patch = (id: Id, p: Partial<AutoSortRule>) => rules && update(rules.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const move = (i: number, d: -1 | 1) => {
    if (!rules) return;
    const j = i + d;
    if (j < 0 || j >= rules.length) return;
    const next = [...rules];
    [next[i], next[j]] = [next[j], next[i]];
    update(next);
  };

  const matchOptions: { value: RuleMatch; label: string }[] = [
    { value: 'domain', label: t('seRuleDomain', 'Site is') },
    { value: 'url', label: t('seRuleUrl', 'Link contains') },
    { value: 'title', label: t('seRuleTitle', 'Title contains') },
    { value: 'regex', label: t('seRuleRegex', 'Matches regular expression') },
  ];

  if (!rules) return <p className="v-empty">{t('seLoading', 'Loading…')}</p>;
  const exists = (id: Id) => !!state.folders[id];
  return (
    <div>
      <p className="v-sub">
        {t('seRulesHelp', 'When you save tabs, each one is checked against these rules from top to bottom and filed into the folder of the first rule it matches. Tabs that match no rule are saved as usual.')}
      </p>
      {!folders.length && <p className="v-warn">{t('seRulesNoFolders', 'Create a folder first: rules file tabs into folders.')}</p>}
      {rules.length ? (
        <ol className="v-rules">
          {rules.map((r, i) => {
            const problem = ruleProblem(r, exists);
            const n = i + 1;
            const pid = 'rule-p-' + r.id;
            return (
              <li key={r.id} className={'v-rule' + (r.enabled ? '' : ' off')}>
                <span className="v-rule-n" aria-hidden="true">
                  {n}
                </span>
                <Checkbox
                  checked={r.enabled}
                  aria-label={t('seRuleEnabled', 'Rule $1 is on', [n])}
                  onCheckedChange={(v) => patch(r.id, { enabled: v })}
                />
                <select aria-label={t('seRuleMatch', 'Rule $1: how to match', [n])} value={r.match} onChange={(e) => patch(r.id, { match: e.target.value as RuleMatch })}>
                  {matchOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={r.pattern}
                  placeholder={r.match === 'domain' ? t('seRuleDomainPh', 'example.com') : r.match === 'regex' ? t('seRuleRegexPh', '^https://docs\\.') : t('seRulePatternPh', 'text')}
                  aria-label={t('seRulePattern', 'Rule $1: what to match', [n])}
                  aria-invalid={!!problem && problem !== t('seRuleNoFolder', 'Choose a folder.')}
                  aria-describedby={problem ? pid : undefined}
                  onChange={(e) => patch(r.id, { pattern: e.target.value })}
                />
                <select aria-label={t('seRuleFolder', 'Rule $1: folder', [n])} value={exists(r.folderId) ? r.folderId : ''} onChange={(e) => patch(r.id, { folderId: e.target.value })}>
                  <option value="" disabled>
                    {t('seRuleChooseFolder', 'Choose a folder…')}
                  </option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {indentLabel(f.label, f.depth)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t('seRuleTag', 'Rule $1: tag to add', [n])}
                  value={r.tagId && state.tags[r.tagId] ? r.tagId : ''}
                  onChange={(e) => {
                    const v = e.target.value;
                    const next: AutoSortRule = { ...r, tagId: v || undefined };
                    if (!v) delete next.tagId;
                    update(rules.map((x) => (x.id === r.id ? next : x)));
                  }}
                >
                  <option value="">{t('seRuleNoTag', 'No tag')}</option>
                  {tags.map((tag) => (
                    <option key={tag.id} value={tag.id}>
                      {tag.name}
                    </option>
                  ))}
                </select>
                <span className="v-rule-btns">
                  <IconButton disabled={i === 0} aria-label={t('seRuleUp', 'Move rule $1 up', [n])} onClick={() => move(i, -1)}>
                    ↑
                  </IconButton>
                  <IconButton
                   
                   
                    disabled={i === rules.length - 1}
                    aria-label={t('seRuleDown', 'Move rule $1 down', [n])}
                    onClick={() => move(i, 1)}
                  >
                    ↓
                  </IconButton>
                  <IconButton danger aria-label={t('seRuleDelete', 'Delete rule $1', [n])} onClick={() => update(rules.filter((x) => x.id !== r.id))}>
                    <Icon name="trash" />
                  </IconButton>
                </span>
                {problem && (
                  <p id={pid} className="v-error v-rule-problem">
                    {problem}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="v-sub">{t('seNoRules', 'No rules yet.')}</p>
      )}
      <Button
       
        size="sm"
        onClick={() => update([...rules, { id: newId(), match: 'domain', pattern: '', folderId: folders[0]?.id ?? '', enabled: true }])}
      >
        <Icon name="plus" /> {t('seAddRule', 'Add rule')}
      </Button>
    </div>
  );
}

// ---------------- Shortcuts ----------------

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');

export function Shortcuts() {
  const [commands, setCommands] = useState<chrome.commands.Command[] | null>(null);
  useEffect(() => {
    let alive = true;
    void Promise.resolve()
      .then(() => chrome.commands.getAll())
      .then((c) => alive && setCommands(c))
      .catch(() => alive && setCommands([]));
    return () => {
      alive = false;
    };
  }, []);
  const mod = isMac() ? '⌘' : 'Ctrl';
  const page: [string, string][] = [
    ['/', t('seKeySearch', 'Search')],
    [`${mod}+K`, t('seKeyPalette', 'Command palette')],
    [`${mod}+Z`, t('seKeyUndo', 'Undo')],
    [`${mod}+Shift+Z`, t('seKeyRedo', 'Redo')],
    ['J / K', t('seKeyMove', 'Move between items')],
    ['X', t('seKeySelect', 'Select the focused item')],
    ['Enter', t('seKeyOpen', 'Open the focused item')],
    ['F2', t('seKeyRename', 'Rename')],
    ['Delete', t('seKeyDelete', 'Delete')],
    ['Esc', t('seKeyEsc', 'Cancel or clear')],
    ['?', t('seKeyHelp', 'Show all shortcuts')],
  ];
  const commandLabel = (c: chrome.commands.Command) => {
    switch (c.name) {
      case 'save-all': return t('seCmdSaveAll', 'Save all tabs');
      case 'open-side-panel': return t('seCmdSidePanel', 'Open the side panel');
      case 'open-dashboard': return t('seCmdDashboard', 'Open Tabula Rasa');
      case 'save-current-tab': return t('seCmdSaveTab', 'Save the current tab');
      case '_execute_action': return t('seCmdAction', 'Click the toolbar button');
    }
    return c.description || c.name || '';
  };
  return (
    <div className="v-grid2">
      <div>
        <h3 className="v-h3">{t('seKeysBrowser', 'Anywhere in the browser')}</h3>
        {commands === null ? (
          <p className="v-sub">{t('seLoading', 'Loading…')}</p>
        ) : (
          <dl className="v-keys">
            {commands.map((c) => (
              <div key={c.name}>
                <dt>{c.shortcut ? <kbd>{c.shortcut}</kbd> : <span className="v-muted">{t('seKeyNotSet', 'Not set')}</span>}</dt>
                <dd>{commandLabel(c)}</dd>
              </div>
            ))}
          </dl>
        )}
        <Button size="sm" onClick={() => void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })}>
          <Icon name="keyboard" /> {t('seKeysChange', 'Change browser shortcuts')}
        </Button>
      </div>
      <div>
        <h3 className="v-h3">{t('seKeysPage', 'On the dashboard')}</h3>
        <dl className="v-keys">
          {page.map(([k, label]) => (
            <div key={k}>
              <dt>
                <kbd>{k}</kbd>
              </dt>
              <dd>{label}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
