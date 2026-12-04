/**
 * Open browser tabs for agents (REQ-5): listing windows and their tabs, and saving chosen tabs into the library
 * through the agent change pipeline. Nothing here opens, reloads, navigates or reads the content of a tab
 * (REQ-5.0.4); the only thing done to a tab is closing it after a confirmed save, when the agent asks for that.
 */
import { agentError, type ClientInfo, type ErrorBody } from '../../agent/protocol';
import type { ToolInput, ToolResult } from '../../agent/schemas';
import type { Id } from '../../core/model';
import { isOwnPage } from '../../core/restore';
import { isEligible, isNeverSaved, nativeGroupInfo, saveTabs, tabUrl, type SaveOptions } from '../save';
import { accessOff, type AgentService, type ChangeOutcome, type Plan, type ToolResponse } from './service';

type OpenTabs = ToolResult<'list_open_tabs'>;
type Skip = ToolResult<'save_open_tabs'>['skipped'][number];

/**
 * Every window with its tabs in tab-strip order, leaving out only Tabula Rasa's own pages (AC 5.1). Only what the
 * tab strip already shows is reported: id, title, URL, pinned, active and the native tab group.
 */
export async function listOpenTabs(): Promise<OpenTabs> {
  const wins = await chrome.windows.getAll({ populate: true });
  const all = wins.flatMap((w) => w.tabs ?? []);
  const groups = await nativeGroupInfo(all);
  return {
    windows: wins
      .filter((w) => w.id !== undefined)
      .map((w) => ({
        windowId: w.id!,
        focused: !!w.focused,
        tabs: [...(w.tabs ?? [])]
          .sort((a, b) => a.index - b.index)
          .filter((t) => t.id !== undefined && !isOwnPage(tabUrl(t)))
          .map((t) => {
            const tab: OpenTabs['windows'][number]['tabs'][number] = {
              tabId: t.id!,
              windowId: t.windowId,
              title: t.title ?? '',
              url: tabUrl(t),
              pinned: !!t.pinned,
              active: !!t.active,
            };
            const g = (t.groupId ?? -1) !== -1 ? groups.get(t.groupId!) : undefined;
            if (g) tab.nativeGroup = { title: g.title ?? '', color: g.color };
            return tab;
          }),
      })),
  };
}

/**
 * `save_open_tabs`: saves the chosen tabs into a new group (optionally titled and in a folder) or onto the end of an
 * existing group, with the same eligibility and duplicate rules as a manual save, and closes them only once the save
 * is confirmed in storage, when asked to (REQ-5.0.2, REQ-5.0.3).
 *
 * The tabs were picked one by one, so pinned and grouped tabs count as chosen, as they do for a manual "save this
 * window"; the excluded-sites list still applies. The write goes through the agent pipeline, so it is snapshotted,
 * checked and rolled back like any other agent change.
 */
export async function saveOpenTabs(service: AgentService, params: ToolInput<'save_open_tabs'>, client: ClientInfo): Promise<ToolResponse> {
  const settings = await service.settings();
  if (settings.agentAccess === 'off') return { ok: false, error: accessOff() };

  const skipped: Skip[] = [];
  const chosen: chrome.tabs.Tab[] = [];
  for (const tabId of [...new Set(params.tabIds)]) {
    let tab: chrome.tabs.Tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      skipped.push({ tabId, reason: 'closed' });
      continue;
    }
    if (isNeverSaved(tab) || !isEligible(tab, settings, 'pinned-grouped')) skipped.push({ tabId, reason: 'not-saveable' });
    else chosen.push(tab);
  }

  const target = 'groupId' in params.target ? params.target : null;
  const fresh = 'newGroup' in params.target ? params.target.newGroup : null;
  let outcome: ChangeOutcome<Plan> | null = null;

  const opts: SaveOptions = {
    settings,
    store: service.store,
    quiet: true,
    requireSaved: true,
    close: !!params.close,
    // An agent saving a single tab still wants duplicates reported, so it is never an "explicit single" save.
    explicitSingle: false,
    commit: async (_label, update, added) => {
      outcome = await service.change({
        tool: 'save_open_tabs',
        client,
        summary: params.summary,
        plan: (state) => {
          if (target && !state.groups[target.groupId]) return notFound('group', target.groupId);
          if (fresh?.folderId && !state.folders[fresh.folderId]) return notFound('folder', fresh.folderId);
          return { next: update(state), counts: { groupsCreated: added.groups, tabsSaved: added.tabs } };
        },
      });
      // Throwing tells saveTabs the save didn't happen, so it closes nothing.
      if (!outcome.ok) throw new Error(outcome.error.message);
    },
  };
  if (target) opts.targetGroupId = target.groupId;
  if (fresh?.title !== undefined) opts.title = fresh.title;
  // A new group goes to Unfiled unless a folder is named; auto-sort rules are for the user's own saves.
  if (!target) opts.folderId = fresh?.folderId ?? null;

  const r = chosen.length ? await saveTabs(chosen, opts) : null;
  const done = outcome as ChangeOutcome<Plan> | null;
  if (done && !done.ok) return done;
  if (r && !r.ok) return { ok: false, error: agentError('invalid', `The tabs could not be saved: ${r.error ?? 'unknown error'}. No tab was closed.`) };
  for (const tabId of r?.duplicateTabIds ?? []) skipped.push({ tabId, reason: 'duplicate' });
  if (!done || !r) {
    // Still through the pipeline, so access and the lock are checked and the refusal is logged like any other.
    const refused = await service.change({
      tool: 'save_open_tabs',
      client,
      summary: params.summary,
      plan: () => agentError('invalid', 'None of those tabs could be saved, so nothing was changed and no tab was closed.', { skipped: sortSkips(skipped) }),
    });
    return refused.ok ? { ok: false, error: agentError('invalid', 'Nothing was saved.') } : refused;
  }
  const result: ToolResult<'save_open_tabs'> = {
    changeId: done.changeId!,
    groupId: r.groupIds[0],
    saved: r.saved,
    skipped: sortSkips(skipped),
    revision: done.revision,
  };
  return { ok: true, result };
}

/** Skips in the order the agent listed the tabs is not worth tracking; by tab id is stable and easy to scan. */
function sortSkips(skips: Skip[]): Skip[] {
  return [...skips].sort((a, b) => a.tabId - b.tabId);
}

/** The error for a target group or folder that doesn't exist (any more). */
function notFound(kind: 'group' | 'folder', id: Id): ErrorBody {
  return agentError('not-found', `There is no ${kind} with id ${id}.`, { id });
}
