/** Saving open browser tabs dropped from the Live tabs panel into the library. */
import { newId, type Id } from '../../core/model';
import * as ops from '../../core/ops';
import { isOwnPage } from '../../core/restore';
import type { Settings } from '../../core/settings';
import type { Store } from '../../core/store';
import { closeSavedTabs, isNeverSaved, nativeGroupInfo, toSavedTab } from '../../background/save';
import type { DropAction } from '../dnd/resolve';
import { t } from '../i18n';

type LiveAction = Extract<NonNullable<DropAction>, { kind: 'live' }>;

async function sourceTabs(source: LiveAction['source']): Promise<chrome.tabs.Tab[]> {
  if (source.type === 'liveTab') {
    const ids = source.tabIds.length ? source.tabIds : [source.tabId];
    const tabs = await Promise.all(ids.map((id) => chrome.tabs.get(id).catch(() => undefined)));
    return tabs.filter((x): x is chrome.tabs.Tab => !!x);
  }
  if (source.type === 'liveGroup') return chrome.tabs.query({ groupId: source.groupId });
  return chrome.tabs.query({ windowId: source.windowId });
}

/** Returns the number of tabs saved, or 0 if none were savable. */
export async function saveLiveDrop(store: Store, action: LiveAction, settings: Settings): Promise<{ saved: number; groupId: Id | null; label: string }> {
  const tabs = (await sourceTabs(action.source)).filter((x) => !isNeverSaved(x) && !isOwnPage(x.url));
  if (!tabs.length) return { saved: 0, groupId: null, label: '' };
  const info = await nativeGroupInfo(tabs);
  const saved = tabs.map((x) => toSavedTab(x, info));
  let groupId: Id;
  let label: string;
  if (action.dest.type === 'group') {
    groupId = action.dest.groupId;
    const index = action.dest.index;
    label = t('opSaveInto', 'Save $1 tabs into a group', [saved.length]);
    await store.apply(label, (s) => ops.addTabsToGroup(s, groupId, saved, index));
  } else {
    groupId = newId();
    const { folderId, index } = action.dest;
    label = t('opSaveNew', 'Save $1 tabs as a new group', [saved.length]);
    await store.apply(label, (s) => ops.createGroup(s, { id: groupId, folderId, tabs: saved, title: ops.defaultGroupTitle(new Date()), index }));
  }
  if (settings.closeOnSave) {
    const ids = tabs.map((x) => x.id).filter((x): x is number => x !== undefined);
    await closeSavedTabs(ids);
  }
  return { saved: saved.length, groupId, label };
}
