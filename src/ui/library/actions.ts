/** All library edits the UI performs, each one undoable with an Undo toast. */
import { useMemo } from 'react';
import { findTab, folderPath, newId, normalizeEditedUrl, type Group, type Id, type LibraryState, type SavedTab, type TabGroupColor } from '../../core/model';
import * as ops from '../../core/ops';
import { copyText } from '../../core/io';
import { openSavedTab, restoreGroup, restoreTabs } from '../../core/restore';
import { saveSettings } from '../../core/settings';
import { useToast } from '../components/Toast';
import { t } from '../i18n';
import { emptySelection, useLib } from './context';

export type CopyFormat = 'title-url' | 'url' | 'markdown' | 'pipe';

export async function writeClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand?.('copy') ?? false;
    ta.remove();
    return ok;
  }
}

/** Tabs from the current browser window that Tabula Rasa can save (for Add window / Replace). */
export async function currentWindowTabs(): Promise<SavedTab[]> {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const self = chrome.runtime.getURL('');
  const groups = new Map<number, chrome.tabGroups.TabGroup>();
  for (const tb of tabs) {
    if (tb.groupId !== undefined && tb.groupId >= 0 && !groups.has(tb.groupId)) {
      try {
        groups.set(tb.groupId, await chrome.tabGroups.get(tb.groupId));
      } catch {
        /* group vanished */
      }
    }
  }
  return tabs
    .filter((tb) => tb.url && !tb.url.startsWith(self) && tb.url !== 'chrome://newtab/')
    .map((tb) => {
      const g = tb.groupId !== undefined && tb.groupId >= 0 ? groups.get(tb.groupId) : undefined;
      return {
        id: newId(),
        url: tb.url!,
        title: tb.title || tb.url!,
        ...(tb.favIconUrl && !tb.favIconUrl.startsWith('data:') ? { favIconUrl: tb.favIconUrl } : {}),
        ...(tb.pinned ? { pinned: true } : {}),
        ...(g ? { nativeGroup: { key: String(g.id), title: g.title ?? '', color: g.color as TabGroupColor } } : {}),
      };
    });
}

export function useActions() {
  const lib = useLib();
  const toast = useToast();
  const { store } = lib;

  return useMemo(() => {
    const run = async (label: string, fn: (s: LibraryState) => LibraryState, opts: { quiet?: boolean } = {}) => {
      try {
        const before = store.getState();
        const after = await store.apply(label, fn);
        if (after !== before && !opts.quiet) toast(label, { onUndo: () => void store.undo() });
        return true;
      } catch (e) {
        const msg = e instanceof ops.OpError ? e.message : t('errSaveFailed', "Couldn't save that change. Your data wasn't changed.");
        toast(msg, { kind: 'error' });
        return false;
      }
    };
    const st = () => store.getState();
    const groupName = (g?: Group) => (g?.title || t('untitled', 'Untitled'));
    /** An error toast about file access, with a button to the extension's details page where the switch is. */
    const fileAccessToast = (msg: string) =>
      toast(msg, {
        kind: 'error',
        action: { label: t('openSettings', 'Open settings'), run: () => void chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }) },
      });
    /**
     * Tells the user which restored tabs were kept because they couldn't be opened. When every kept tab is a file link
     * without file access, the message says how to fix that instead of the general one.
     */
    const reportKept = (r: { failed: Id[]; needFileAccess: Id[] }) => {
      if (!r.failed.length) return;
      if (r.needFileAccess.length === r.failed.length)
        fileAccessToast(t('fileAccessMany', 'Turn on “Allow access to file URLs” for Tabula Rasa to open file links. $1 tabs were kept.', [r.failed.length]));
      else toast(t('restoreSkipped', '$1 tabs couldn’t be opened and were kept.', [r.failed.length]), { kind: 'error' });
    };

    return {
      run,
      undo: async () => {
        const label = await store.undo();
        if (label) toast(t('undone', 'Undid: $1', [label]), { action: { label: t('redo', 'Redo'), run: () => void store.redo() } });
      },
      redo: async () => {
        const label = await store.redo();
        if (label) toast(t('redone', 'Redid: $1', [label]));
      },

      // ---- folders ----
      async createFolder(parentId: Id | null = null, name = t('newFolder', 'New folder'), opts: { edit?: boolean; index?: number } = {}) {
        const id = newId();
        const ok = await run(t('opCreateFolder', 'Create folder'), (s) => ops.createFolder(s, { id, name, parentId, index: opts.index }), { quiet: true });
        if (ok && opts.edit !== false) lib.setEditing({ kind: 'folder', id });
        return ok ? id : null;
      },
      renameFolder: (id: Id, name: string) => run(t('opRenameFolder', 'Rename folder'), (s) => ops.renameFolder(s, id, name), { quiet: true }),
      setFolderColor: (id: Id, color: string | undefined) => run(t('opFolderColor', 'Change folder colour'), (s) => ops.setFolderColor(s, id, color), { quiet: true }),
      toggleFolder: (id: Id) => store.apply('Toggle folder', (s) => ops.setFolderCollapsed(s, id, !s.folders[id]?.collapsed), { undoable: false }),
      moveFolder: (id: Id, parentId: Id | null, index?: number) => run(t('opMoveFolder', 'Move folder'), (s) => ops.moveFolder(s, id, parentId, index)),
      async deleteFolder(id: Id, mode: 'keep' | 'delete') {
        const f = st().folders[id];
        if (!f) return;
        if (lib.folder === id) lib.setFolder(f.parentId ?? 'all');
        await run(
          mode === 'keep' ? t('opDeleteFolderKeep', 'Delete folder $1 (groups kept)', [f.name]) : t('opDeleteFolder', 'Delete folder $1', [f.name]),
          (s) => ops.deleteFolder(s, id, mode),
        );
      },

      // ---- groups ----
      async createGroup(folderId: Id | null, tabs: SavedTab[] = [], title?: string) {
        const id = newId();
        const ok = await run(t('opCreateGroup', 'Create group'), (s) => ops.createGroup(s, { id, folderId, tabs, title: title ?? ops.defaultGroupTitle(new Date()) }), { quiet: true });
        if (ok) lib.setEditing({ kind: 'group', id });
        return ok ? id : null;
      },
      renameGroup: (id: Id, title: string) => run(t('opRenameGroup', 'Rename group'), (s) => ops.renameGroup(s, id, title), { quiet: true }),
      setNote: (id: Id, note: string) => run(t('opEditNote', 'Edit note'), (s) => ops.setGroupNote(s, id, note), { quiet: true }),
      toggleStar: (ids: Id[]) => {
        const on = !ids.every((id) => st().groups[id]?.starred);
        return run(on ? t('opStar', 'Star') : t('opUnstar', 'Unstar'), (s) => ops.setGroupFlag(s, ids, 'starred', on), { quiet: true });
      },
      toggleLock: (ids: Id[]) => {
        const on = !ids.every((id) => st().groups[id]?.locked);
        return run(on ? t('opLock', 'Lock') : t('opUnlock', 'Unlock'), (s) => ops.setGroupFlag(s, ids, 'locked', on), { quiet: true });
      },
      toggleCollapsed: (id: Id) => store.apply('Toggle group', (s) => ops.setGroupFlag(s, [id], 'collapsed', !s.groups[id]?.collapsed), { undoable: false }),
      setAllCollapsed: (ids: Id[], collapsed: boolean) => store.apply('Collapse all', (s) => ops.setAllCollapsed(s, ids, collapsed), { undoable: false }),
      setTags: (id: Id, tagIds: Id[]) => run(t('opTags', 'Change tags'), (s) => ops.setGroupTags(s, id, tagIds), { quiet: true }),
      toggleTag: (ids: Id[], tagId: Id) => run(t('opTags', 'Change tags'), (s) => ops.toggleTagOnGroups(s, ids, tagId), { quiet: true }),
      async deleteGroups(ids: Id[]) {
        const locked = ids.filter((id) => st().groups[id]?.locked);
        const n = ids.length - locked.length;
        if (!n) {
          toast(t('lockedNoDelete', 'Locked groups can’t be deleted. Unlock them first.'), { kind: 'error' });
          return;
        }
        const label = n === 1 ? t('opDeleteGroup', 'Delete $1', [groupName(st().groups[ids.find((i) => !locked.includes(i))!])]) : t('opDeleteGroups', 'Delete $1 groups', [n]);
        await run(label, (s) => ops.deleteGroups(s, ids));
        if (locked.length) toast(t('lockedSkipped', '$1 locked groups were kept.', [locked.length]));
        lib.setSelection(emptySelection());
      },
      moveGroups: (ids: Id[], folderId: Id | null, index?: number) =>
        run(ids.length === 1 ? t('opMoveGroup', 'Move group') : t('opMoveGroups', 'Move $1 groups', [ids.length]), (s) => ops.moveGroups(s, ids, folderId, index)),
      mergeGroups: (target: Id, sources: Id[]) => run(t('opMerge', 'Merge into $1', [groupName(st().groups[target])]), (s) => ops.mergeGroups(s, target, sources)),
      async addWindow(id: Id) {
        const tabs = await currentWindowTabs();
        if (!tabs.length) return toast(t('noTabsToAdd', 'No tabs in this window to add.'));
        await run(t('opAddWindow', 'Add $1 tabs to $2', [tabs.length, groupName(st().groups[id])]), (s) => ops.addTabsToGroup(s, id, tabs));
      },
      async replaceWithWindow(id: Id) {
        const tabs = await currentWindowTabs();
        if (!tabs.length) return toast(t('noTabsToAdd', 'No tabs in this window to add.'));
        await run(t('opReplace', 'Replace $1 with this window', [groupName(st().groups[id])]), (s) => ops.replaceGroupTabs(s, id, tabs));
      },
      async restoreGroups(ids: Id[], opts: { asWindow?: boolean; keep?: boolean } = {}) {
        const s = lib.settings;
        for (const id of ids) {
          try {
            const r = await restoreGroup(store, id, {
              where: opts.asWindow ? 'new' : s.restoreWhere,
              background: s.restoreInBackground,
              nativeGroups: s.restoreNativeGroups,
              removeAfter: !opts.keep && s.removeAfterRestore,
              asWindow: opts.asWindow,
            });
            reportKept(r);
          } catch {
            toast(t('restoreFailed', 'Couldn’t restore that group.'), { kind: 'error' });
          }
        }
        if (!opts.keep && s.removeAfterRestore) toast(t('restored', 'Restored'), { onUndo: () => void store.undo() });
      },
      async restoreTabIds(tabIds: Id[], opts: { asWindow?: boolean; keep?: boolean } = {}) {
        const s = lib.settings;
        const tabs = tabIds.map((id) => findTab(st(), id)?.tab).filter((x): x is SavedTab => !!x);
        const r = await restoreTabs(tabs, { where: opts.asWindow ? 'new' : 'current', background: s.restoreInBackground, nativeGroups: s.restoreNativeGroups });
        if (!opts.keep && s.removeAfterRestore && r.opened.length) await run(t('restored', 'Restored'), (x) => ops.deleteTabs(x, r.opened));
        reportKept(r);
        lib.setSelection(emptySelection());
      },

      // ---- tabs ----
      async openTab(tabId: Id, e?: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; button?: number }) {
        const keep = !!(e && (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1)) || !lib.settings.removeAfterRestore;
        const background = !!(e && (e.ctrlKey || e.metaKey || e.button === 1));
        const before = store.getState();
        const r = await openSavedTab(store, tabId, { keep, background });
        if (r.reason === 'file-access') fileAccessToast(t('fileAccessOne', 'Turn on “Allow access to file URLs” for Tabula Rasa to open file links. The tab was kept.'));
        else if (r.reason) toast(t('openBlocked', 'Chrome doesn’t let extensions open that page, so it was kept.'), { kind: 'error' });
        else if (store.getState() !== before) toast(t('opened', 'Opened and removed from the list'), { onUndo: () => void store.undo() });
      },
      deleteTabs: (ids: Id[]) => {
        lib.setSelection(emptySelection());
        return run(ids.length === 1 ? t('opDeleteTab', 'Delete tab') : t('opDeleteTabs', 'Delete $1 tabs', [ids.length]), (s) => ops.deleteTabs(s, ids, { force: true }));
      },
      moveTabs: (ids: Id[], groupId: Id, index?: number) => run(ids.length === 1 ? t('opMoveTab', 'Move tab') : t('opMoveTabs', 'Move $1 tabs', [ids.length]), (s) => ops.moveTabs(s, ids, groupId, index)),
      async tabsToNewGroup(ids: Id[], folderId: Id | null, title?: string) {
        const id = newId();
        const ok = await run(t('opNewGroupFromTabs', 'Move $1 tabs to a new group', [ids.length]), (s) => ops.createGroupFromTabs(s, ids, { id, folderId, title: title ?? ops.defaultGroupTitle(new Date()) }));
        lib.setSelection(emptySelection());
        if (ok && !title) lib.setEditing({ kind: 'group', id });
        return ok ? id : null;
      },
      /** Copies tabs in place (each copy right after its original) as one undoable change. */
      async duplicateTabs(ids: Id[]) {
        const newIds = Object.fromEntries(ids.map((id) => [id, newId()]));
        const ok = await run(ids.length === 1 ? t('opDuplicateTab', 'Duplicate tab') : t('opDuplicateTabs', 'Duplicate $1 tabs', [ids.length]), (s) => ops.duplicateTabs(s, ids, newIds));
        lib.setSelection(emptySelection());
        return ok;
      },
      renameTab: (id: Id, title: string) => run(t('opRenameTab', 'Rename tab'), (s) => ops.updateTab(s, id, { title }), { quiet: true }),
      editTabUrl: async (id: Id, typed: string) => {
        const url = normalizeEditedUrl(typed);
        if (!url) {
          toast(t('badUrl', 'That isn’t a link that can be opened, so the old one was kept.'), { kind: 'error' });
          return false;
        }
        return run(t('opEditUrl', 'Edit link'), (s) => ops.updateTab(s, id, { url }), { quiet: true });
      },
      toggleTabStar: (ids: Id[]) => {
        const on = !ids.every((id) => findTab(st(), id)?.tab.starred);
        return run(on ? t('opStar', 'Star') : t('opUnstar', 'Unstar'), (s) => ops.setTabsStarred(s, ids, on), { quiet: true });
      },

      // ---- tags ----
      async createTag(name: string, color: string) {
        const id = newId();
        await run(t('opCreateTag', 'Create tag'), (s) => ops.createTag(s, { id, name, color }), { quiet: true });
        return id;
      },
      renameTag: (id: Id, name: string) => run(t('opRenameTag', 'Rename tag'), (s) => ops.updateTag(s, id, { name }), { quiet: true }),
      recolorTag: (id: Id, color: string) => run(t('opRecolorTag', 'Change tag colour'), (s) => ops.updateTag(s, id, { color }), { quiet: true }),
      deleteTag: (id: Id) => run(t('opDeleteTag', 'Delete tag'), (s) => ops.deleteTag(s, id)),

      // ---- clipboard ----
      async copyTabs(tabs: SavedTab[], format: CopyFormat) {
        const ok = await writeClipboard(copyText(tabs, format));
        toast(ok ? t('copied', 'Copied $1 links', [tabs.length]) : t('copyFailed', 'Couldn’t copy to the clipboard'), { kind: ok ? 'info' : 'error' });
      },

      excludeSite: async (site: string) => {
        const next = [...new Set([...lib.settings.excludedSites, site])];
        await saveSettings({ excludedSites: next });
      },
      folderLabel: (id: Id | null) => (id ? folderPath(st(), id).map((f) => f.name).join(' / ') : t('unfiled', 'Unfiled')),
    };
  }, [store, toast, lib]);
}

export type Actions = ReturnType<typeof useActions>;
