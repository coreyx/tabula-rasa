import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { sample } from '../../../core/__tests__/fixtures';
import { loadRules, RULES_KEY } from '../../../core/rules';
import { loadSettings } from '../../../core/settings';
import type { ChromeFake } from '../../../../test/chrome-fake';
import { matchesSearch, ruleProblem, SettingsView } from '../SettingsView';
import { renderView } from './render';

const fake = () => chrome as unknown as ChromeFake;
const section = (name: string) => screen.getByRole('region', { name });

describe('settings helpers', () => {
  it('matches every word, ignoring case and accents', () => {
    expect(matchesSearch('', 'anything')).toBe(true);
    expect(matchesSearch('THÈME', 'Theme')).toBe(true);
    expect(matchesSearch('pinned include', 'Include pinned tabs')).toBe(true);
    expect(matchesSearch('pinned window', 'Include pinned tabs')).toBe(false);
  });

  it('explains what is wrong with a rule', () => {
    const base = { id: 'r', match: 'domain' as const, pattern: 'x.com', folderId: 'A', enabled: true };
    const exists = (id: string) => id === 'A';
    expect(ruleProblem(base, exists)).toBeNull();
    expect(ruleProblem({ ...base, pattern: ' ' }, exists)).toMatch(/Enter what to match/);
    expect(ruleProblem({ ...base, match: 'regex', pattern: '(' }, exists)).toMatch(/regular expression/);
    expect(ruleProblem({ ...base, folderId: 'gone' }, exists)).toMatch(/Choose a folder/);
  });
});

describe('SettingsView', () => {
  async function setup() {
    const user = userEvent.setup();
    const r = await renderView(<SettingsView />, { state: sample() });
    await screen.findByRole('heading', { name: 'Settings', level: 1 });
    return { user, ...r };
  }

  it('saves toggles, choices and numbers right away', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('checkbox', { name: 'Close tabs after saving them' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Theme' }), 'dark');
    await user.selectOptions(screen.getByRole('combobox', { name: 'When I click the toolbar button' }), 'save');
    const days = screen.getByRole('spinbutton', { name: 'Days to keep closed tabs' });
    await user.clear(days);
    await user.type(days, '90');
    await user.tab();
    await waitFor(async () => {
      const s = await loadSettings();
      expect(s.closeOnSave).toBe(false);
      expect(s.theme).toBe('dark');
      expect(s.toolbarAction).toBe('save');
      expect(s.historyDays).toBe(90);
    });
  });

  it('shows the save-each-window toggle on by default and saves a change', async () => {
    const { user } = await setup();
    const toggle = screen.getByRole('checkbox', { name: 'Save each window as its own group' });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    await waitFor(async () => expect((await loadSettings()).groupByWindow).toBe(false));
    expect(toggle).not.toBeChecked();
  });

  it('offers the three incognito choices, defaulting to No, and saves each one', async () => {
    const { user } = await setup();
    const choice = screen.getByRole('combobox', { name: 'Include incognito tabs when saving' }) as HTMLSelectElement;
    expect(choice.value).toBe('off');
    expect([...choice.options].map((o) => o.text)).toEqual(['No', 'Yes, and ask every time', 'Yes, automatically']);
    expect(screen.getByText(/stored permanently in your library, backups and exports/)).toBeInTheDocument();
    for (const mode of ['ask', 'auto', 'off'] as const) {
      await user.selectOptions(choice, mode);
      await waitFor(async () => expect((await loadSettings()).incognitoSaving).toBe(mode));
    }
  });

  it('shows the incognito access status only when the choice is on, and follows Allow in incognito', async () => {
    fake()._incognitoAccess = false;
    const { user } = await setup();
    const choice = screen.getByRole('combobox', { name: 'Include incognito tabs when saving' });
    expect(screen.queryByText(/Allow in incognito is off/)).not.toBeInTheDocument();
    expect(screen.queryByText('Allowed in incognito.')).not.toBeInTheDocument();
    await user.selectOptions(choice, 'ask');
    expect(await screen.findByText(/Allow in incognito is off for Tabula Rasa, so this has no effect\. Turn it on at chrome:\/\/extensions\./)).toBeInTheDocument();
    await user.selectOptions(choice, 'off');
    await waitFor(() => expect(screen.queryByText(/Allow in incognito is off/)).not.toBeInTheDocument());
  });

  it('says so when Allow in incognito is on', async () => {
    fake()._incognitoAccess = true;
    const { user } = await setup();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Include incognito tabs when saving' }), 'auto');
    expect(await screen.findByText('Allowed in incognito.')).toBeInTheDocument();
    expect(screen.queryByText(/Allow in incognito is off/)).not.toBeInTheDocument();
  });

  it('rejects out-of-range numbers', async () => {
    const { user } = await setup();
    const days = screen.getByRole('spinbutton', { name: 'Days to keep closed tabs' });
    await user.clear(days);
    await user.type(days, '999');
    expect(days).toHaveAttribute('aria-invalid', 'true');
    await user.tab();
    expect(days).toHaveValue(30);
    expect((await loadSettings()).historyDays).toBe(30);
  });

  it('covers every setting key', async () => {
    await setup();
    const labels = [
      'When I click the toolbar button', 'Close tabs after saving them', 'Include pinned tabs', 'Include tabs in tab groups',
      'Don’t save a tab that is already saved', 'Stay on the current page after saving', 'Show a notification after saving',
      'Add Tabula Rasa to the right-click menu', 'Remove tabs from the list when I open them', 'Open restored groups in',
      'Open restored tabs in the background', 'Recreate tab groups when restoring', 'Keep a history of tabs I close',
      'Days to keep closed tabs', 'Snapshots to keep', 'Sync safety net', 'Bookmark mirror', 'Save backup files to Downloads',
      'Backup files to keep', 'Crash protection', 'Theme', 'Style', 'Density', 'Animations', 'Show site icons',
      'Show the open tabs panel on the dashboard', 'Sidebar width in pixels', 'Sort groups by', 'Sort tabs in a group by',
      'Open Tabula Rasa when the browser starts', 'Page to show first', 'Show what’s new after an update', 'Language',
    ];
    for (const l of labels) expect(screen.getByLabelText(l)).toBeInTheDocument();
  });

  it('searches settings by any word, case- and accent-insensitively', async () => {
    const { user } = await setup();
    const search = screen.getByRole('searchbox', { name: 'Search settings' });
    await user.type(search, 'PINNÉD');
    expect(screen.getByLabelText('Include pinned tabs')).toBeInTheDocument();
    expect(screen.queryByLabelText('Theme')).not.toBeInTheDocument();
    const sections = screen.getAllByRole('region').map((r) => r.getAttribute('aria-labelledby')).filter((id) => id?.startsWith('se-h-'));
    expect(sections).toEqual(['se-h-saving']);
    await user.clear(search);
    await user.type(search, 'regex');
    expect(screen.getByRole('region', { name: 'Auto-sort rules' })).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, 'zzzz');
    expect(screen.getByText('No settings match “zzzz”.')).toBeInTheDocument();
  });

  it('manages excluded sites', async () => {
    const { user } = await setup();
    const sites = section('Excluded sites');
    await user.type(within(sites).getByRole('textbox', { name: 'Site to exclude' }), 'https://www.Example.com/page');
    await user.click(within(sites).getByRole('button', { name: /Add site/ }));
    await waitFor(async () => expect((await loadSettings()).excludedSites).toEqual(['example.com']));
    expect(within(sites).getByText('example.com')).toBeInTheDocument();
    await user.type(within(sites).getByRole('textbox', { name: 'Site to exclude' }), 'not a site');
    await user.click(within(sites).getByRole('button', { name: /Add site/ }));
    expect(within(sites).getByRole('alert')).toHaveTextContent('Enter a site like example.com.');
    await user.click(within(sites).getByRole('button', { name: 'Stop excluding example.com' }));
    await waitFor(async () => expect((await loadSettings()).excludedSites).toEqual([]));
  });

  it('renames, recolours, deletes (undoably) and creates tags', async () => {
    const { user, store } = await setup();
    const tags = section('Tags');
    const name = within(tags).getByRole('textbox', { name: 'Name of tag Work' });
    await user.clear(name);
    await user.type(name, 'Office{Enter}');
    await waitFor(() => expect(store.getState().tags['tag-work'].name).toBe('Office'));

    const color = within(tags).getByLabelText('Colour of Office');
    fireEvent.change(color, { target: { value: '#123456' } });
    fireEvent.blur(color);
    await waitFor(() => expect(store.getState().tags['tag-work'].color).toBe('#123456'));

    await user.click(within(tags).getByRole('button', { name: 'Delete tag Reading' }));
    await waitFor(() => expect(store.getState().tags['tag-reading']).toBeUndefined());
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(store.getState().tags['tag-reading']).toBeDefined());

    await user.type(within(tags).getByRole('textbox', { name: 'New tag name' }), 'personal');
    await user.click(within(tags).getByRole('button', { name: /Add tag/ }));
    expect(within(tags).getByRole('alert')).toHaveTextContent('A tag called “personal” already exists.');
    await user.clear(within(tags).getByRole('textbox', { name: 'New tag name' }));
    await user.type(within(tags).getByRole('textbox', { name: 'New tag name' }), 'Travel');
    await user.click(within(tags).getByRole('button', { name: /Add tag/ }));
    await waitFor(() => expect(Object.values(store.getState().tags).some((t) => t.name === 'Travel')).toBe(true));
  });

  it('edits auto-sort rules', async () => {
    const { user } = await setup();
    const rules = section('Auto-sort rules');
    expect(await within(rules).findByText('No rules yet.')).toBeInTheDocument();
    await user.click(within(rules).getByRole('button', { name: /Add rule/ }));
    await user.type(within(rules).getByRole('textbox', { name: 'Rule 1: what to match' }), 'github.com');
    await user.selectOptions(within(rules).getByRole('combobox', { name: 'Rule 1: folder' }), 'B');
    await user.selectOptions(within(rules).getByRole('combobox', { name: 'Rule 1: tag to add' }), 'tag-work');
    await waitFor(async () => {
      const saved = await loadRules();
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ match: 'domain', pattern: 'github.com', folderId: 'B', tagId: 'tag-work', enabled: true });
    });

    await user.click(within(rules).getByRole('button', { name: /Add rule/ }));
    await user.selectOptions(within(rules).getByRole('combobox', { name: 'Rule 2: how to match' }), 'regex');
    await user.type(within(rules).getByRole('textbox', { name: 'Rule 2: what to match' }), '[[(');
    expect(within(rules).getByText('This isn’t a valid regular expression.')).toBeInTheDocument();

    await user.click(within(rules).getByRole('button', { name: 'Move rule 2 up' }));
    await waitFor(async () => expect((await loadRules()).map((r) => r.match)).toEqual(['regex', 'domain']));
    await user.click(within(rules).getByRole('button', { name: 'Delete rule 1' }));
    await user.click(within(rules).getByRole('checkbox', { name: 'Rule 1 is on' }));
    await waitFor(async () => {
      const saved = await loadRules();
      expect(saved).toHaveLength(1);
      expect(saved[0].enabled).toBe(false);
    });
  });

  it('picks up rules changed elsewhere', async () => {
    await setup();
    await chrome.storage.local.set({ [RULES_KEY]: [{ id: 'x', match: 'url', pattern: 'wiki', folderId: 'A', enabled: true }] });
    expect(await screen.findByDisplayValue('wiki')).toBeInTheDocument();
  });

  it('lists keyboard shortcuts and links to the browser’s shortcut page', async () => {
    const { user } = await setup();
    const keys = section('Keyboard shortcuts');
    expect(await within(keys).findByText('Ctrl+Shift+1')).toBeInTheDocument();
    expect(within(keys).getByText('Save all tabs')).toBeInTheDocument();
    await user.click(within(keys).getByRole('button', { name: /Change browser shortcuts/ }));
    await waitFor(() => expect(fake()._tabs.some((t) => t.url === 'chrome://extensions/shortcuts')).toBe(true));
  });

  it('asks for the bookmarks permission before turning on the mirror', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('checkbox', { name: 'Bookmark mirror' }));
    await waitFor(async () => expect((await loadSettings()).bookmarkMirror).toBe(true));
    expect(fake().permissions._granted.has('bookmarks')).toBe(true);
  });

  it('keeps file backups off when the downloads permission is refused', async () => {
    fake().permissions.request = async () => false;
    const { user } = await setup();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Save backup files to Downloads' }), 'weekly');
    expect(await screen.findByText(/need permission to save files/)).toBeInTheDocument();
    expect((await loadSettings()).fileBackups).toBe('off');
  });
});

describe('About', () => {
  it('shows the version, the project link and an optional support link that opens in a new tab', async () => {
    await renderView(<SettingsView />);
    const about = section('About');
    expect(within(about).getByText(/Version \d+\.\d+\.\d+\./)).toBeInTheDocument();
    expect(within(about).getByRole('link', { name: 'Source code and issues' })).toHaveAttribute('href', 'https://github.com/coreyx/tabula-rasa');
    const builtWith = within(about).getByRole('link', { name: 'Built with SpecDevShip' });
    expect(builtWith).toHaveAttribute('href', 'https://specdevship.com');
    expect(builtWith).toHaveAttribute('target', '_blank');
    const support = within(about).getByRole('link', { name: /Support Tabula Rasa on Ko-fi/ });
    expect(support).toHaveAttribute('href', 'https://ko-fi.com/coreystruzan');
    expect(support).toHaveAttribute('target', '_blank');
    expect(support).toHaveAttribute('rel', expect.stringContaining('noreferrer'));
    expect(within(about).getByText(/entirely optional/)).toBeInTheDocument();
  });

  it('is found by searching for donate', async () => {
    const user = userEvent.setup();
    await renderView(<SettingsView />);
    await user.type(screen.getByRole('searchbox'), 'donate');
    expect(section('About')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Saving' })).toBeNull();
  });
});
