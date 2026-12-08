# Chrome Web Store listing

Everything to paste into the Developer Dashboard for Tabula Rasa. Keep it in step with the extension: when a release
adds a permission or changes what data it handles, change this file in the same pull request.

## Store listing tab

**Name:** Tabula Rasa

**Summary** (132 characters at most; this is 110):

> Save your open tabs into groups and folders, then find and restore them later. Free, open source, and private.

**Category:** Productivity. **Language:** English.

**Detailed description:**

```
Close your tabs without losing them. Tabula Rasa saves your open tabs into groups, keeps them in folders you arrange by dragging, and brings them back whenever you want.

SAVE
- Save this tab, this window, every window, a tab group, or the tabs to the left or right, from the toolbar menu, the right-click menu, or Ctrl+Shift+1 (Cmd+Shift+1 on a Mac).
- Saving several windows makes one group per window, so nothing becomes one big pile.
- Optional rules sort new saves into folders by site.

ORGANIZE
- Nested folders, groups with notes, tags, stars and locks. Drag anything anywhere.
- Rename, merge and move groups, and move or duplicate tabs, one or many at a time.
- Undo and redo for every change.

FIND
- Fast search across titles, links and notes, with operators like #folder, @tag, is:starred and "exact phrases".
- A command palette (Ctrl+K), a side panel, and the "tr" keyword in the address bar.

KEEP IT SAFE
- Automatic snapshots, optional scheduled backup files, an optional sync safety net and an optional bookmark mirror.
- Recently closed tabs, kept as long as you choose.
- Import from OneTab, TheTab, Session Buddy, Tab Session Manager, Toby or a plain list of links, and export to JSON, Markdown, CSV, bookmarks or a shareable page.

PRIVATE BY DESIGN
- No accounts, no tracking, no analytics, and no network requests of its own. Nothing leaves your computer without your permission.
- Incognito tabs are never saved unless you turn that on.
- Free and open source (MIT): https://github.com/coreyx/tabula-rasa. If it saves you time, there is an optional support link in Settings; nothing is locked behind it.

OPTIONAL: AGENT ACCESS
- Turn on Agent access and an AI agent running on your own computer can read, and if you allow it, tidy your library through a local connector. What it reads goes only to your agent (a cloud agent sends it to its provider; use a local AI model for complete privacy). It is off until you enable it, every change is snapshotted first, and every change can be undone.
```

**Screenshots** (1280 x 800, in `docs/store/screenshots/`, with the caption to use for each):

1. `01-library.png`: "Your tabs in groups and folders, searchable in an instant."
2. `02-save-menu.png`: "Save a tab, a window or everything from the toolbar."
3. `03-side-panel.png`: "Keep your library open in the side panel."
4. `04-dark.png`: "Light and dark themes, with Bold and Minimal styles."

**Privacy policy URL:** https://github.com/coreyx/tabula-rasa/blob/main/docs/privacy-policy.md

**Support URL:** https://github.com/coreyx/tabula-rasa/issues

## Privacy practices tab

**Single purpose:**

> Tabula Rasa saves the tabs you have open into named groups and folders, and lets you search, organize, back up and
> restore them later.

**Permission justifications** (one box per permission):

| Permission | Justification |
|---|---|
| `tabs` | Reads the links and titles of your open tabs so they can be saved, and opens, moves, closes and groups tabs when you save or restore. |
| `tabGroups` | Saves the name and colour of Chrome tab groups with their tabs and recreates them when you restore. |
| `storage` | Stores your saved groups, folders, tags and settings in the extension's local storage. |
| `unlimitedStorage` | A library can hold tens of thousands of tabs and snapshots, which is more than the default storage limit. |
| `contextMenus` | Adds "Save" entries to the right-click menu on pages and tabs. |
| `alarms` | Schedules snapshots, backup files, the optional sync copy and the cleanup of recently closed tabs. Service workers can't keep timers. |
| `notifications` | Confirms a save and, if you turn on incognito saving with "ask", asks whether to save the incognito tabs it held back. |
| `sidePanel` | Shows your library in Chrome's side panel next to the page you are on. |
| `favicon` | Shows each saved tab's site icon from Chrome's own icon cache, with no network request. |
| `bookmarks` (optional) | Only if you turn on the bookmark mirror: copies your groups into a bookmarks folder. Requested when you switch it on. |
| `downloads` (optional) | Only when you export or run a file backup: saves the file to your computer and tidies away the old backup files it made itself. Requested when first needed. |
| `nativeMessaging` (optional) | Only if you turn on Agent access: lets the extension talk to the local connector program on your computer. Requested when you switch it on. |

**Host permissions:** none. **Remote code:** the extension does not use remote code; everything it runs is in the package.

**Data usage** (Dashboard form). The extension handles the links and titles of pages you save, which Google's form
treats as web history and website content. It keeps them on your device and sends nothing to the developer. They leave the device only through features the user turns on: the sync safety net, the bookmark mirror (if Chrome syncs bookmarks), or Agent access with a cloud-based agent. Check the boxes
the form's definitions require, and certify all three statements: the data is not sold to third parties, not used or
transferred for purposes unrelated to the single purpose, and not used to determine creditworthiness or for lending.
When the form's wording is in doubt, say you handle the data and that it stays local unless the user turns one of those features on; the Dashboard
form is the authority on how Google defines "collect".

## Test instructions

None needed: no sign-in. To try it, open a few tabs, press Ctrl+Shift+1 (Cmd+Shift+1 on a Mac), then open the
dashboard from the toolbar menu.

## Before each submission

- [ ] The version in `public/manifest.json`, `package.json` and `CHANGELOG.md` match, and `npm run zip` made the file.
- [ ] Permissions in the table above match `public/manifest.json`.
- [ ] The privacy policy still describes what the release does.
- [ ] The screenshots show made-up tabs only (see `docs/store/screenshots/README.md`).
