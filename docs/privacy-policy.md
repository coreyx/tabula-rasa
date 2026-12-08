# Tabula Rasa privacy policy

Effective 7 December 2026

Tabula Rasa is a free, open-source Chrome extension that saves your open tabs into groups and folders. This page says
what it does with your data. The short version: **nothing leaves your computer without your permission, and
nothing is ever sent to the developer.**

## What Tabula Rasa stores

When you save tabs, it keeps each tab's link (URL), title and icon address, and the groups, folders, tags, notes and
settings you create. It also keeps a list of recently closed tabs (if you leave that on), automatic snapshots of your
library, and a short log of changes made by an AI agent (if you turn on Agent access).

All of this is kept in Chrome's extension storage on your computer. Tabula Rasa has no accounts, no servers and no
analytics, and it makes no network requests of its own. The icons you see next to saved tabs come from Chrome's own
icon cache, not from the websites.

## What leaves your computer, and only if you choose it

- **Sync safety net (off unless you turn it on).** A small copy of your most recent groups is written to Chrome's sync
  storage, so Chrome Sync can carry it to your other signed-in browsers. Chrome and your Google account handle that
  copy under Google's own privacy terms; Tabula Rasa never sees or sends it anywhere else.
- **Backup files and exports (when you ask for them).** Backups and exports are written to a file on your computer
  through Chrome's downloads. Where the file goes after that is up to you.
- **Bookmark mirror (off unless you turn it on).** Your groups are copied into a folder in your Chrome bookmarks, which
  Chrome Sync may then sync like any other bookmark.
- **Agent access (off unless you turn it on).** An AI agent running on your own computer can read, and if you allow it
  change, your library through a local connector. This travels over a local pipe between Chrome and a program on your
  computer, not over the internet. If your agent uses a cloud AI service, what it reads from your library is then sent
  to that service; with a local AI model it stays on your computer. What the agent does with your data is governed by
  that agent's own terms; you can watch and undo every change it makes.
- **Links to outside pages (only when you click them).** Settings and the menu link to the project's source code,
  to SpecDevShip (the workflow it was built with) and to a Ko-fi page where you can optionally support the work. They
  open in a new browser tab when you click them. Tabula Rasa sends nothing to those sites, and the extension does not
  depend on them.
- **Incognito tabs (off unless you turn it on).** By default, tabs in incognito windows are never saved. If you choose
  to save them, they are stored permanently in your library, backups and exports, like any other saved tab.

## What it never does

It does not sell or share your data, does not use it for advertising or credit decisions, does not track you, and does
not load or run code from the internet.

## Permissions

The extension asks for browser permissions only to do what it says: reading your open tabs to save them, opening
saved tabs, showing notifications and a side panel, keeping backups on a schedule, and storing your library. Each one
is explained in the [store listing notes](store/listing.md).

## Deleting your data

Remove saved tabs inside the extension, or remove the extension: Chrome deletes its stored data with it. A copy in
Chrome Sync, bookmarks or a backup file you saved is separate; delete those yourself.

## Changes and contact

If this policy changes, the new version is published in the project's repository with a new effective date. Questions
or concerns: open an issue at https://github.com/coreyx/tabula-rasa/issues.
