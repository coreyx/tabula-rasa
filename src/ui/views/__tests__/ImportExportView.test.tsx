import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sample } from '../../../core/__tests__/fixtures';
import { exportJson } from '../../../core/io';
import { DEFAULT_SETTINGS, loadSettings } from '../../../core/settings';
import { listSnapshots } from '../../../core/snapshots';
import { buildExport, ImportExportView, scopeGroups } from '../ImportExportView';
import { renderView } from './render';
import { setPendingImport, takePendingImport } from '../pendingImport';

const PIPE = ['https://x.example/ | X', 'https://y.example/ | Y', 'javascript:alert(1) | Bad', '', 'https://z.example/ | Z'].join('\n');

let blobs: Blob[] = [];
const origCreate = URL.createObjectURL;
const origRevoke = URL.revokeObjectURL;
beforeEach(() => {
  blobs = [];
  URL.createObjectURL = ((b: Blob) => (blobs.push(b), 'blob:x')) as typeof URL.createObjectURL;
  URL.revokeObjectURL = () => undefined;
});
afterEach(() => {
  URL.createObjectURL = origCreate;
  URL.revokeObjectURL = origRevoke;
});

async function setup() {
  const user = userEvent.setup();
  const r = await renderView(<ImportExportView />, { state: sample() });
  await screen.findByRole('heading', { name: 'Import and export', level: 1 });
  return { user, ...r };
}

async function pasteAndPreview(user: ReturnType<typeof userEvent.setup>, text: string) {
  const area = screen.getByRole('textbox', { name: 'Or paste text' });
  await user.click(area);
  await user.paste(text);
  await user.click(screen.getByRole('button', { name: 'Preview' }));
}

const allUrls = (s: ReturnType<typeof sample>) => Object.values(s.groups).flatMap((g) => g.tabs.map((t) => t.url));

describe('ImportExportView import', () => {
  it('previews pasted text with counts and skipped entries', async () => {
    const { user } = await setup();
    await pasteAndPreview(user, PIPE);
    expect(await screen.findByRole('heading', { name: 'Found: OneTab (URL | Title)' })).toBeInTheDocument();
    const tile = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling;
    expect(tile('Groups')).toHaveTextContent('2');
    expect(tile('Tabs')).toHaveTextContent('3');
    expect(screen.getByText('1 invalid or unsafe entry will be skipped.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import 2 groups' })).toBeInTheDocument();
  });

  it('shows the parser’s message for input it cannot use', async () => {
    const { user } = await setup();
    await pasteAndPreview(user, 'just some words, no links');
    expect(await screen.findByRole('alert')).toHaveTextContent(/No links found/);
    expect(screen.queryByRole('button', { name: /^Import / })).not.toBeInTheDocument();
  });

  it('merges into a chosen folder, and the merge can be undone', async () => {
    const { user, store } = await setup();
    await pasteAndPreview(user, PIPE);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Put imported groups in' }), 'B');
    await user.click(screen.getByRole('button', { name: 'Import 2 groups' }));
    expect(await screen.findByText('Imported 2 groups with 3 tabs.')).toBeInTheDocument();
    const s = store.getState();
    expect(Object.keys(s.groups)).toHaveLength(6);
    const imported = Object.values(s.groups).filter((g) => g.tabs.some((t) => t.url.includes('.example/') && /[xyz]\.example/.test(t.url)));
    expect(imported).toHaveLength(2);
    expect(imported.every((g) => g.folderId === 'B')).toBe(true);
    expect(allUrls(s)).not.toContain('javascript:alert(1)');
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(Object.keys(store.getState().groups)).toHaveLength(4));
  });

  it('replaces the library only after confirming, taking a snapshot first', async () => {
    const { user, store } = await setup();
    await pasteAndPreview(user, PIPE);
    await user.click(await screen.findByRole('radio', { name: /Replace/ }));
    await user.click(screen.getByRole('button', { name: 'Replace my library…' }));
    let dialog = await screen.findByRole('dialog', { name: 'Replace your whole library?' });
    expect(dialog).toHaveTextContent('All 4 groups you have now will be replaced by the 2 groups');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(Object.keys(store.getState().groups)).toHaveLength(4);

    await user.click(screen.getByRole('button', { name: 'Replace my library…' }));
    dialog = await screen.findByRole('dialog', { name: 'Replace your whole library?' });
    await user.click(within(dialog).getByRole('button', { name: 'Replace library' }));
    expect(await screen.findByText('Imported 2 groups with 3 tabs.')).toBeInTheDocument();
    expect(Object.keys(store.getState().groups)).toHaveLength(2);
    expect(allUrls(store.getState()).sort()).toEqual(['https://x.example/', 'https://y.example/', 'https://z.example/']);
    const snaps = await listSnapshots();
    expect(snaps).toHaveLength(1);
    expect(snaps[0]).toMatchObject({ reason: 'import', groups: 4 });
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(Object.keys(store.getState().groups)).toHaveLength(4));
  });

  it('can take settings from a full backup on replace, keeping onboarding', async () => {
    const backup = exportJson(sample(), { settings: { ...DEFAULT_SETTINGS, theme: 'dark', onboarded: false }, rules: [] });
    const { user } = await setup();
    await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, onboarded: true } });
    await pasteAndPreview(user, backup);
    expect(await screen.findByRole('heading', { name: 'Found: Tabula Rasa (JSON export)' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Replace/ }));
    await user.click(screen.getByRole('checkbox', { name: 'Also use the settings from this file' }));
    await user.click(screen.getByRole('button', { name: 'Replace my library…' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace library' }));
    await screen.findByText(/^Imported 4 groups/);
    const s = await loadSettings();
    expect(s.theme).toBe('dark');
    expect(s.onboarded).toBe(true);
  });

  it('imports from a chosen file', async () => {
    const { user } = await setup();
    const file = new File(['https://one.example/\nhttps://two.example/\n'], 'links.txt', { type: 'text/plain' });
    await user.upload(screen.getByLabelText(/Choose a file/), file);
    expect(await screen.findByRole('heading', { name: 'Found: List of URLs' })).toBeInTheDocument();
    expect(screen.getByText('links.txt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import 1 group' })).toBeInTheDocument();
  });
});

describe('ImportExportView export', () => {
  it('downloads a full JSON backup by default', async () => {
    const { user } = await setup();
    expect(screen.getByText('4 groups, 5 tabs.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Download/ }));
    await waitFor(() => expect(blobs).toHaveLength(1));
    const json = JSON.parse(await blobs[0].text());
    expect(json.app).toBe('tabula-rasa');
    expect(json.data.groups).toHaveLength(4);
    expect(await screen.findByText('Download started.')).toBeInTheDocument();
  });

  it('exports one folder as Markdown', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('radio', { name: /Markdown/ }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'What to export' }), 'A');
    expect(screen.getByText('2 groups, 3 tabs.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Download/ }));
    await waitFor(() => expect(blobs).toHaveLength(1));
    const md = await blobs[0].text();
    expect(md).toContain('https://a.com/');
    expect(md).toContain('https://c.com/');
    expect(md).not.toContain('https://d.com/');
  });

  it('copies pipe text to the clipboard', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('radio', { name: /OneTab text/ }));
    await user.click(screen.getByRole('button', { name: /Copy/ }));
    expect(await screen.findByText('Copied to the clipboard.')).toBeInTheDocument();
    const copied = await navigator.clipboard.readText();
    expect(copied).toContain('https://a.com/ | a');
    expect(copied).toContain('https://e.com/ | e');
  });

  it('builds every format', async () => {
    const s = sample();
    const groups = scopeGroups(s, '');
    expect(scopeGroups(s, 'B').map((g) => g.id)).toEqual(['g3']);
    expect(await buildExport('urls', s, groups)).toContain('https://e.com/');
    expect(await buildExport('csv', s, groups)).toContain('https://b.com/');
    expect(await buildExport('html', s, groups)).toMatch(/<DL>|<dl>/i);
    expect(await buildExport('share', s, groups, { title: 'Mine' })).toContain('Mine');
    const withHistory = JSON.parse(await buildExport('json', s, groups, { history: true }));
    expect(Array.isArray(withHistory.data.history)).toBe(true);
  });
});

describe('ImportExportView file drops', () => {
  it('previews a file dropped on the import panel', async () => {
    await setup();
    const file = new File(['https://one.example/\nhttps://two.example/\n'], 'dropped.txt', { type: 'text/plain' });
    const panel = screen.getByRole('region', { name: 'Import' });
    fireEvent.dragOver(panel, { dataTransfer: { types: ['Files'], files: [file] } });
    expect(panel.className).toContain('over');
    fireEvent.drop(panel, { dataTransfer: { types: ['Files'], files: [file] } });
    expect(await screen.findByText('dropped.txt')).toBeInTheDocument();
    expect(panel.className).not.toContain('over');
  });

  it('picks up a file dropped elsewhere on the dashboard', async () => {
    setPendingImport(new File(['https://one.example/\n'], 'parked.txt', { type: 'text/plain' }));
    await setup();
    expect(await screen.findByText('parked.txt')).toBeInTheDocument();
    expect(takePendingImport()).toBeNull(); // taken exactly once
  });
});
