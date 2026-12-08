/** Release notes (REQ-23.0.2). Shown after updates when "Show what's new" is on, and from the menu. */
import { useSettings } from '../hooks';
import { t } from '../i18n';
import '../styles/views.css';
import { Checkbox } from '../components/Checkbox';

interface Release {
  version: string;
  date: string;
  /** One line above the list: what this release is. */
  intro: string;
  items: string[];
}

function releases(): Release[] {
  return [
    {
      version: '1.0.0',
      date: '2026-12-07',
      intro: t('wn100Intro', 'The first release on the Chrome Web Store, with agent access, per-window saving and more.'),
      items: [
        t('wn100a', 'Agent access: let an AI agent on your computer read and, if you allow it, organize your library. Off until you turn it on in Settings, and every change can be undone.'),
        t('wn100b', 'Saving several windows at once makes one group per window. Turn it off in Settings if you want a single group.'),
        t('wn100c', 'An option to save incognito tabs when you save by hand, asking each time or automatically. Off by default, and saved tabs are stored permanently.'),
        t('wn100d', 'Duplicate saved tabs from the tab menu, the D key or the selection bar, and a New group button at the top of the list.'),
        t('wn100e', 'New installs open a save menu on the first toolbar click instead of saving everything.'),
        t('wn100f', 'Resize the folder pane, rename the open folder from its heading, and drop groups on sub-folders.'),
        t('wn100h', 'Settings has an About section with the version and an optional link to support the project on Ko-fi.'),
        t('wn100g', 'Dark mode no longer flashes light on refresh, and many small fixes to saving, restoring and the side panel.'),
      ],
    },
    {
      version: '0.1.0',
      date: '2026-11-30',
      intro: t('wn010Intro', 'The first release of Tabula Rasa, a free and open-source tab saver.'),
      items: [
        t('wn010a', 'Save all tabs, one tab, the tabs to the left or right, a tab group, a window or every window, from the toolbar, the right-click menu or Ctrl+Shift+1.'),
        t('wn010b', 'Nested folders you can rename, reorder and nest by dragging. Drag handles stay put whichever folder you open.'),
        t('wn010c', 'Groups with notes, tags, stars and locks, and undo and redo for every change.'),
        t('wn010d', 'Fast search with operators, a command palette (Ctrl+K) and the “tr” keyword in the address bar.'),
        t('wn010e', 'A side panel, a live panel of your open tabs you can drag from, and a toolbar menu.'),
        t('wn010f', 'Recently closed tabs, kept for as long as you choose.'),
        t('wn010g', 'Automatic snapshots, a sync safety net, an optional bookmark mirror and scheduled backup files.'),
        t('wn010h', 'Import from OneTab, TheTab and other tab tools and export to JSON, OneTab text, Markdown, bookmarks, CSV or a shareable page.'),
        t('wn010i', 'Statistics, light and dark themes, Bold and Minimal styles, and full keyboard control.'),
        t('wn010j', 'No accounts, no tracking and no network access. Everything stays on your computer.'),
      ],
    },
  ];
}

export function WhatsNewView() {
  const [settings, set] = useSettings();
  let current = '';
  try {
    current = chrome.runtime.getManifest().version;
  } catch {
    /* not in an extension */
  }
  return (
    <section className="v-view v-whatsnew" aria-labelledby="wn-title">
      <header className="v-head">
        <div>
          <h1 id="wn-title" className="v-title">
            {t('wnTitle', 'What’s new')}
          </h1>
          {current && <p className="v-sub">{t('wnCurrent', 'You’re using version $1.', [current])}</p>}
        </div>
      </header>
      {releases().map((r) => (
        <article key={r.version} className="v-card" aria-labelledby={'wn-' + r.version}>
          <h2 id={'wn-' + r.version} className="v-card-title">
            {t('wnVersion', 'Version $1', [r.version])}{' '}
            <time className="v-muted" dateTime={r.date}>
              {new Date(r.date + 'T12:00:00').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}
            </time>
          </h2>
          <p>{r.intro}</p>
          <ul className="v-notes">
            {r.items.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </article>
      ))}
      <label className="v-switch">
        <Checkbox checked={settings.showWhatsNew} onCheckedChange={(v) => set({ showWhatsNew: v })} />
        <span>{t('seWhatsNew', 'Show what’s new after an update')}</span>
      </label>
    </section>
  );
}
