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
