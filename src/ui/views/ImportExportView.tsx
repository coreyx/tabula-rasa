/** Import (REQ-15) from a file or pasted text with a preview and Merge/Replace, and export in several formats. */
import { useEffect, useId, useMemo, useState, type DragEvent } from 'react';
import { takePendingImport } from './pendingImport';
import { loadHistory } from '../../core/history';
import {
  applyImport,
  exportJson,
  groupsInTreeOrder,
  parseImport,
  toBookmarksHtml,
  toCsv,
  toMarkdown,
  toPipeText,
  toShareHtml,
  toUrlList,
  type ImportFormat,
  type ImportMode,
  type ImportResult,
} from '../../core/io';
import { descendantFolderIds, type Group, type Id, type LibraryState } from '../../core/model';
import { loadRules } from '../../core/rules';
import { loadSettings, normalizeSettings, saveSettings } from '../../core/settings';
import { pruneSnapshots, takeSnapshot } from '../../core/snapshots';
import { ConfirmDialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toast';
import { plural, t } from '../i18n';
import { useActions, writeClipboard } from '../library/actions';
import { useLib } from '../library/context';
import { downloadText, fileStamp, folderOptions, indentLabel } from './util';
import '../styles/views.css';
import { Checkbox } from '../components/Checkbox';
import { Button, buttonClass } from '../components/Button';

export function formatLabel(f: ImportFormat): string {
  switch (f) {
    case 'tabula-rasa': return t('ioFmtTr', 'Tabula Rasa (JSON export)');
    case 'reference': return t('ioFmtRef', 'TheTab (JSON export)');
    case 'pipe': return t('ioFmtPipe', 'OneTab (URL | Title)');
    case 'session-buddy': return t('ioFmtSb', 'Session Buddy (JSON)');
    case 'tab-session-manager': return t('ioFmtTsm', 'Tab Session Manager (JSON)');
    case 'toby': return t('ioFmtToby', 'Toby (JSON)');
    case 'urls': return t('ioFmtUrls', 'List of URLs');
  }
  return f;
}

export function importCounts(r: ImportResult) {
  return {
    groups: r.groups.length,
    tabs: r.groups.reduce((n, g) => n + g.tabs.length, 0),
    folders: r.folders.length,
    tags: r.tags.length,
    skipped: r.skipped,
  };
}

const MAX_FILE = 50 * 1024 * 1024;

export function ImportExportView() {
  return (
    <section className="v-view v-io" aria-labelledby="io-title">
      <header className="v-head">
        <div>
          <h1 id="io-title" className="v-title">
            {t('ioTitle', 'Import and export')}
          </h1>
          <p className="v-sub">{t('ioSub', 'Bring tabs in from other tools, or take everything with you. Nothing leaves this computer unless you share the file.')}</p>
        </div>
      </header>
      <div className="v-grid2 v-io-grid">
        <ImportPanel />
        <ExportPanel />
      </div>
    </section>
  );
}

// ---------------- Import ----------------

function ImportPanel() {
  const { store, state } = useLib();
  const actions = useActions();
  const toast = useToast();
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<ImportMode>('merge');
  const [target, setTarget] = useState('');
  const [withSettings, setWithSettings] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [dragging, setDragging] = useState(false);
  const textId = useId();
  const fileId = useId();
  const folders = useMemo(() => folderOptions(state), [state]);

  const preview = (input: string) => {
    setDone('');
    try {
      const r = parseImport(input);
      setResult(r);
      setError('');
      setWithSettings(false);
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE) {
      setResult(null);
      setError(t('ioTooBig', 'That file is too large to import (over 50 MB).'));
      return;
    }
    try {
      const content = await file.text();
      setFileName(file.name);
      setText(content.length > 200_000 ? '' : content);
      // Very large files are not echoed into the textarea; the parsed result holds everything.
      preview(content);
    } catch {
      setResult(null);
      setError(t('ioReadFailed', 'Couldn’t read that file.'));
    }
  };

  const reset = () => {
    setResult(null);
    setText('');
    setFileName('');
    setError('');
    setConfirm(false);
  };

  const finish = (r: ImportResult) => {
    const c = importCounts(r);
    const msg = t('ioImported', 'Imported $1 groups with $2 tabs.', [c.groups, c.tabs]);
    setDone(msg);
    reset();
  };

  const runMerge = async (r: ImportResult) => {
    setBusy(true);
    try {
      const ok = await actions.run(t('ioOpImport', 'Import $1 groups', [r.groups.length]), (s) =>
        applyImport(s, r, 'merge', { targetFolderId: target || null }),
      );
      if (ok) finish(r);
    } finally {
      setBusy(false);
    }
  };

  const runReplace = async (r: ImportResult) => {
    setConfirm(false);
    setBusy(true);
    try {
      await takeSnapshot('import');
      const s = await loadSettings();
      await pruneSnapshots(s.snapshotLimit);
      const label = t('ioOpReplace', 'Replace library with import');
      await store.replaceAll(label, applyImport(store.getState(), r, 'replace'));
      if (withSettings && r.settings !== undefined) {
        // Keep this browser's onboarding state; everything else comes from the file.
        await saveSettings({ ...normalizeSettings(r.settings), onboarded: s.onboarded });
      }
      toast(label, { onUndo: () => void store.undo() });
      finish(r);
    } catch {
      toast(t('ioReplaceFailed', 'Couldn’t replace your library. Nothing was changed.'), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  // A file dropped elsewhere on the dashboard arrives here; preview it as if it had been chosen.
  useEffect(() => {
    const f = takePendingImport();
    if (f) void readFile(f);
    // Only on mount: the parked file is taken exactly once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    void readFile(e.dataTransfer?.files?.[0]);
  };

  const counts = result && importCounts(result);

  return (
    <section
      className={'v-card v-drop' + (dragging ? ' over' : '')}
      aria-labelledby="io-import"
      onDragOver={(e) => {
        if ([...(e.dataTransfer?.types ?? [])].includes('Files')) {
          e.preventDefault();
          e.stopPropagation();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <h2 id="io-import" className="v-card-title">
        <Icon name="upload" /> {t('ioImport', 'Import')}
      </h2>
      <p className="v-sub">
        {t('ioImportHelp', 'Tabula Rasa JSON, TheTab’s JSON export, OneTab text (URL | Title), Session Buddy, Tab Session Manager, Toby, or a plain list of links.')}
      </p>

      <div className="v-file">
        <label htmlFor={fileId} className={buttonClass()}>
          <Icon name="upload" /> {t('ioChooseFile', 'Choose a file…')}
        </label>
        <input
          id={fileId}
          className="vh"
          type="file"
          accept=".json,.txt,.text,.md,.csv,application/json,text/plain"
          onChange={(e) => {
            void readFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <span className="v-muted">{fileName || t('ioDropHint', 'or drop a file here')}</span>
      </div>

      <label htmlFor={textId} className="v-label">
        {t('ioPasteLabel', 'Or paste text')}
      </label>
      <textarea
        id={textId}
        className="v-textarea"
        rows={6}
        value={text}
        spellCheck={false}
        placeholder={t('ioPastePh', 'https://example.com | Example')}
        onChange={(e) => {
          setText(e.target.value);
          setFileName('');
        }}
      />
      <div className="v-actions">
        <Button disabled={!text.trim()} onClick={() => preview(text)}>
          {t('ioPreview', 'Preview')}
        </Button>
        {(result || text) && (
          <Button onClick={reset}>
            {t('ioClear', 'Clear')}
          </Button>
        )}
      </div>

      <div aria-live="polite">
        {error && (
          <p className="v-error" role="alert">
            {error}
          </p>
        )}
        {done && <p className="v-ok">{done}</p>}
      </div>

      {result && counts && (
        <div className="v-preview" aria-labelledby="io-preview-h">
          <h3 id="io-preview-h" className="v-h3">
            {t('ioFound', 'Found: $1', [formatLabel(result.format)])}
          </h3>
          <dl className="v-tiles small">
            <div className="v-tile">
              <dt>{t('ioGroups', 'Groups')}</dt>
              <dd>{counts.groups}</dd>
            </div>
            <div className="v-tile">
              <dt>{t('ioTabs', 'Tabs')}</dt>
              <dd>{counts.tabs}</dd>
            </div>
            <div className="v-tile">
              <dt>{t('ioFolders', 'Folders')}</dt>
              <dd>{counts.folders}</dd>
            </div>
            <div className="v-tile">
              <dt>{t('ioTags', 'Tags')}</dt>
              <dd>{counts.tags}</dd>
            </div>
          </dl>
          {counts.skipped > 0 && (
            <p className="v-warn">
              {plural(counts.skipped, 'ioSkippedOne', '1 invalid or unsafe entry will be skipped.', 'ioSkippedMany', '$1 invalid or unsafe entries will be skipped.')}
            </p>
          )}
          {result.groups.length > 0 && (
            <details className="v-details">
              <summary>{t('ioShowGroups', 'Show groups')}</summary>
              <ul className="v-mini-list">
                {result.groups.slice(0, 50).map((g) => (
                  <li key={g.id}>
                    {g.title || t('ioUntitled', 'Untitled group')} · {plural(g.tabs.length, 'ioTabOne', '1 tab', 'ioTabMany', '$1 tabs')}
                  </li>
                ))}
                {result.groups.length > 50 && <li>{t('ioAndMore', 'and $1 more', [result.groups.length - 50])}</li>}
              </ul>
            </details>
          )}

          <fieldset className="v-fieldset">
            <legend className="v-label">{t('ioHow', 'How to import')}</legend>
            <label className="v-radio">
              <input type="radio" name="io-mode" checked={mode === 'merge'} onChange={() => setMode('merge')} />
              <span>
                <strong>{t('ioMerge', 'Merge')}</strong> {t('ioMergeHelp', 'Add to what you have. Can be undone.')}
              </span>
            </label>
            <label className="v-radio">
              <input type="radio" name="io-mode" checked={mode === 'replace'} onChange={() => setMode('replace')} />
              <span>
                <strong>{t('ioReplace', 'Replace')}</strong> {t('ioReplaceHelp', 'Remove everything and use the import instead. A snapshot is taken first.')}
              </span>
            </label>
          </fieldset>

          {mode === 'merge' && (
            <label className="v-field">
              <span className="v-label">{t('ioTarget', 'Put imported groups in')}</span>
              <select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">{t('ioTopLevel', 'Top level')}</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {indentLabel(f.label, f.depth)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {mode === 'replace' && result.settings !== undefined && (
            <label className="v-switch">
              <Checkbox checked={withSettings} onCheckedChange={setWithSettings} />
              <span>{t('ioWithSettings', 'Also use the settings from this file')}</span>
            </label>
          )}

          <div className="v-actions">
            <Button
              variant={mode === 'replace' ? 'danger' : 'primary'}
              disabled={busy}
              onClick={() => (mode === 'merge' ? void runMerge(result) : setConfirm(true))}
            >
              {mode === 'merge'
                ? plural(counts.groups, 'ioDoMergeOne', 'Import 1 group', 'ioDoMergeMany', 'Import $1 groups')
                : t('ioDoReplace', 'Replace my library…')}
            </Button>
          </div>
        </div>
      )}

      {confirm && result && (
        <ConfirmDialog
          title={t('ioConfirmTitle', 'Replace your whole library?')}
          message={t('ioConfirmMsg', 'All $1 groups you have now will be replaced by the $2 groups in this import. A snapshot is taken first, so you can get them back from Backups.', [
            Object.keys(state.groups).length,
            result.groups.length,
          ])}
          confirmLabel={t('ioConfirmBtn', 'Replace library')}
          danger
          onResult={(ok) => (ok ? void runReplace(result) : setConfirm(false))}
        />
      )}
    </section>
  );
}

// ---------------- Export ----------------

export type ExportFormat = 'json' | 'pipe' | 'markdown' | 'html' | 'share' | 'csv' | 'urls';

const EXT: Record<ExportFormat, [string, string]> = {
  json: ['json', 'application/json'],
  pipe: ['txt', 'text/plain'],
  markdown: ['md', 'text/markdown'],
  html: ['html', 'text/html'],
  share: ['html', 'text/html'],
  csv: ['csv', 'text/csv'],
  urls: ['txt', 'text/plain'],
};

/** Groups for an export scope: everything, or a folder with its subfolders. */
export function scopeGroups(state: LibraryState, folderId: Id | ''): Group[] {
  const all = groupsInTreeOrder(state);
  if (!folderId || !state.folders[folderId]) return all;
  const ids = descendantFolderIds(state, folderId);
  return all.filter((g) => g.folderId !== null && ids.has(g.folderId));
}

export async function buildExport(format: ExportFormat, state: LibraryState, groups: Group[], opts: { history?: boolean; title?: string } = {}): Promise<string> {
  switch (format) {
    case 'json': {
      const [settings, rules, history] = await Promise.all([loadSettings(), loadRules(), opts.history ? loadHistory() : Promise.resolve(undefined)]);
      return exportJson(state, { settings, rules, ...(history ? { history } : {}) });
    }
    case 'pipe':
      return toPipeText(groups);
    case 'markdown':
      return toMarkdown(groups, state);
    case 'html':
      return toBookmarksHtml(state, groups);
    case 'share':
      return toShareHtml(groups, opts.title ?? t('ioShareTitle', 'Shared tabs'));
    case 'csv':
      return toCsv(groups, state);
    case 'urls':
      return toUrlList(groups);
  }
}

function ExportPanel() {
  const { state } = useLib();
  const toast = useToast();
  const [format, setFormat] = useState<ExportFormat>('json');
  const [scope, setScope] = useState<string>('');
  const [history, setHistory] = useState(false);
  const [status, setStatus] = useState('');
  const folders = useMemo(() => folderOptions(state), [state]);
  const isJson = format === 'json';
  const groups = useMemo(() => (isJson ? groupsInTreeOrder(state) : scopeGroups(state, scope)), [state, scope, isJson]);
  const tabs = groups.reduce((n, g) => n + g.tabs.length, 0);
  const scopeName = scope && state.folders[scope] ? state.folders[scope].name : '';

  const formats: { id: ExportFormat; label: string; help: string }[] = [
    { id: 'json', label: t('ioExJson', 'Full backup (JSON)'), help: t('ioExJsonH', 'Everything, including folders, tags, notes, settings and auto-sort rules. Import it here to get it all back.') },
    { id: 'pipe', label: t('ioExPipe', 'OneTab text'), help: t('ioExPipeH', 'One “URL | Title” per line, a blank line between groups. OneTab and many other tab tools can import it.') },
    { id: 'markdown', label: t('ioExMd', 'Markdown'), help: t('ioExMdH', 'A heading per group and a list of links.') },
    { id: 'html', label: t('ioExHtml', 'Bookmarks file (HTML)'), help: t('ioExHtmlH', 'Import it into any browser’s bookmarks.') },
    { id: 'share', label: t('ioExShare', 'Web page to share'), help: t('ioExShareH', 'A simple page of links that opens in any browser.') },
    { id: 'csv', label: t('ioExCsv', 'Spreadsheet (CSV)'), help: t('ioExCsvH', 'One row per tab.') },
    { id: 'urls', label: t('ioExUrls', 'List of links'), help: t('ioExUrlsH', 'Just the addresses, one per line.') },
  ];

  const build = () => buildExport(format, state, groups, { history, title: scopeName || undefined });
  const filename = () => `tabula-rasa-${scopeName ? scopeName.replace(/[^\w-]+/g, '-').toLowerCase() + '-' : ''}${fileStamp()}.${EXT[format][0]}`;

  const download = async () => {
    const text = await build();
    if (downloadText(filename(), text, EXT[format][1])) setStatus(t('ioDownloaded', 'Download started.'));
    else toast(t('ioDownloadFailed', 'Couldn’t start the download.'), { kind: 'error' });
  };
  const copy = async () => {
    const ok = await writeClipboard(await build());
    if (ok) setStatus(t('ioCopied', 'Copied to the clipboard.'));
    else toast(t('ioCopyFailed', 'Couldn’t copy to the clipboard.'), { kind: 'error' });
  };

  return (
    <section className="v-card" aria-labelledby="io-export">
      <h2 id="io-export" className="v-card-title">
        <Icon name="download" /> {t('ioExport', 'Export')}
      </h2>
      <fieldset className="v-fieldset">
        <legend className="v-label">{t('ioFormat', 'Format')}</legend>
        {formats.map((f) => (
          <label key={f.id} className="v-radio">
            <input type="radio" name="io-format" checked={format === f.id} onChange={() => setFormat(f.id)} />
            <span>
              <strong>{f.label}</strong> <span className="v-muted">{f.help}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {isJson ? (
        <label className="v-switch">
          <Checkbox checked={history} onCheckedChange={setHistory} />
          <span>{t('ioWithHistory', 'Include recently closed tabs')}</span>
        </label>
      ) : (
        <label className="v-field">
          <span className="v-label">{t('ioScope', 'What to export')}</span>
          <select value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">{t('ioScopeAll', 'All groups')}</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {indentLabel(f.label, f.depth)}
              </option>
            ))}
          </select>
        </label>
      )}

      <p className="v-status">{t('ioExSummary', '$1 groups, $2 tabs.', [groups.length, tabs])}</p>
      <div className="v-actions">
        <Button variant="primary" disabled={!isJson && !groups.length} onClick={() => void download()}>
          <Icon name="download" /> {t('ioDownload', 'Download')}
        </Button>
        <Button disabled={!isJson && !groups.length} onClick={() => void copy()}>
          <Icon name="copy" /> {t('ioCopy', 'Copy')}
        </Button>
      </div>
      <p className="v-ok" role="status" aria-live="polite">
        {status}
      </p>
    </section>
  );
}
