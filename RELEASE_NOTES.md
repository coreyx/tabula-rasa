# Tabula Rasa 1.0.0

The first release on the Chrome Web Store. It adds a way for AI agents to help organize your library, saves each
window as its own group, makes incognito saving an option, and fixes a long list of small things.

## Highlights

- **Let an AI agent tidy your library.** Turn on **Agent access** in Settings and an agent on your computer (Claude
  Code, for one) can read your groups and, if you allow it, reorganize them through a local connector. Every agent
  change is saved first and rolled back if it can't be completed, shows a notice with Undo, and is listed under
  Backups. It is off until you turn it on. What an agent reads goes to that agent, so use a local AI model if you want
  it to stay on your computer.
- **One group per window.** Saving tabs from several windows now makes a group for each window instead of one big
  pile. Turn it off in Settings if you prefer a single group.
- **Incognito tabs, if you want them.** A new setting saves incognito tabs when you save by hand, either after
  asking you each time or automatically into their own group. It is off by default, and saved incognito tabs are
  stored permanently, so Settings says so.
- **Duplicate tabs and make groups.** Copy one saved tab or many from the tab menu, the D key or the selection bar,
  and use the new **New group** button at the top of the list.
- **A save menu on the first click.** New installs open a menu (This tab, This window, All windows) instead of
  saving and closing everything.
- **Roomier and steadier.** Resize the folder pane, rename the open folder from its heading, drop groups on
  sub-folders, and enjoy dark mode without a light flash on refresh.
- **Support the project, if you like.** Settings has a new About section with the version, the source code and a
  Ko-fi link. It is entirely optional, and nothing in the app depends on it.
- **Fixes.** `chrome://` pages reopen, the sync safety net stops rewriting an unchanged copy, grey text meets
  contrast guidelines, the side panel no longer crowds on narrow windows, and quick edits no
  longer flick back to the earlier value. See [CHANGELOG.md](CHANGELOG.md).

## Install

[Install Tabula Rasa from the Chrome Web Store](https://chromewebstore.google.com/detail/tabula-rasa/jmbbngjmedpcalfmbampnblejoaeimpb). To update, Chrome does it for you, and your
saved tabs stay in Chrome's extension storage.

To install the release build by hand instead:

1. Download `tabula-rasa-1.0.0.zip` and unzip it into a folder you'll keep.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped folder (the one that contains `manifest.json`).
4. Pin Tabula Rasa from the puzzle-piece menu. Press Ctrl+Shift+1 (Cmd+Shift+1 on a Mac) to save the current window.

If you used Agent access with a hand-installed copy, the Web Store copy has a different extension ID: open
**Settings > Agent access** and run the install command it shows again with the new ID.

## Known limits

- English only for now; the message catalogue is ready for translations.
- Chrome only.

---

# Tabula Rasa 0.1.0

Tabula Rasa saves your open tabs into groups and folders so you can close them without losing them, then find and
restore them later. This is the first release, for Chrome.

## Highlights

- **Drag and drop that keeps working.** Every folder, group and tab has a drag handle in every view: after switching
  folders, while searching and under any sort order.
- **Folders you can arrange.** Rename by double-click or F2, drag to reorder, and drag sideways to nest or un-nest.
- **Fast search** across titles, links and notes, with `#folder`, `@tag`, `is:starred`, `-exclude` and `"phrases"`.
- **Bring your tabs with you.** Import from TheTab, OneTab, Session Buddy, Tab Session Manager, Toby or a list of links,
  and export to JSON, Markdown, CSV, bookmarks HTML or a shareable page.
- **Hard to lose data.** Undo for every change, automatic snapshots, optional backup files and a sync safety net.

See [CHANGELOG.md](CHANGELOG.md) for the full list.

## Install

Tabula Rasa isn't in the Chrome Web Store yet. To install the release build:

1. Download `tabula-rasa-0.1.0.zip` and unzip it into a folder you'll keep.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped folder (the one that contains `manifest.json`).
4. Pin Tabula Rasa from the puzzle-piece menu. Press Ctrl+Shift+1 (Cmd+Shift+1 on a Mac) to save the current window.

To update, unzip the new version over the same folder and click the reload icon on the extension's card in
`chrome://extensions`. Your saved tabs stay in Chrome's extension storage and aren't touched by updating.

## Known limits

- English only for now; the message catalogue is ready for translations.
- Chrome only.
