/** Open windows and tabs, draggable into the library (REQ-20). */
import { memo, useEffect, useState } from 'react';
import { isOwnPage } from '../../core/restore';
import { Icon } from '../components/Icon';
import { useDragItem } from '../dnd/DndProvider';
import { plural, t } from '../i18n';
import { Favicon } from '../library/Favicon';
import { useLib } from '../library/context';
import { IconButton } from '../components/Button';

interface LiveWindow {
  id: number;
  focused: boolean;
  tabs: chrome.tabs.Tab[];
}

const EVENTS = ['onCreated', 'onRemoved', 'onUpdated', 'onMoved', 'onAttached', 'onDetached', 'onActivated'] as const;

function useLiveWindows(): LiveWindow[] {
  const [wins, setWins] = useState<LiveWindow[]>([]);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const all = await chrome.windows.getAll({ populate: true });
      if (!alive) return;
      setWins(
        all
          .filter((w) => !w.type || w.type === 'normal')
          .map((w) => ({ id: w.id!, focused: !!w.focused, tabs: (w.tabs ?? []).filter((x) => !isOwnPage(x.url)) })),
      );
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 150);
    };
    void load();
    const listeners = EVENTS.map((name) => {
      const ev = chrome.tabs[name] as chrome.events.Event<() => void> | undefined;
      ev?.addListener(schedule);
      return () => ev?.removeListener(schedule);
    });
    chrome.windows.onRemoved?.addListener(schedule);
    return () => {
      alive = false;
      clearTimeout(timer);
      listeners.forEach((off) => off());
      chrome.windows.onRemoved?.removeListener(schedule);
    };
  }, []);
  return wins;
}

export function LivePanel({ onClose }: { onClose: () => void }) {
  const wins = useLiveWindows();
  return (
    <aside className="live-panel" aria-label={t('liveTabs', 'Live tabs')}>
      <header className="panel-head">
        <h2>{t('liveTabs', 'Live tabs')}</h2>
        <IconButton aria-label={t('closePanel', 'Close panel')} onClick={onClose}>
          <Icon name="x" />
        </IconButton>
      </header>
      <p className="muted small">{t('liveHint', 'Drag a tab, a tab group or a whole window onto a group or folder to save it.')}</p>
      {wins.map((w, i) => (
        <LiveWindowBlock key={w.id} win={w} n={i + 1} />
      ))}
    </aside>
  );
}

function LiveWindowBlock({ win, n }: { win: LiveWindow; n: number }) {
  const dnd = useDragItem({ type: 'liveWindow', windowId: win.id }, null);
  const runs: { groupId: number; tabs: chrome.tabs.Tab[] }[] = [];
  for (const tab of win.tabs) {
    const gid = tab.groupId ?? -1;
    const last = runs[runs.length - 1];
    if (last && last.groupId === gid && gid !== -1) last.tabs.push(tab);
    else runs.push({ groupId: gid, tabs: [tab] });
  }
  return (
    <section className="live-window">
      <div ref={dnd.setNodeRef} className="live-window-head" {...dnd.rowProps}>
        {dnd.handleProps && (
          <button {...dnd.handleProps} aria-label={t('dragWindow', 'Drag window $1', [n])}>
            <Icon name="grip" size={14} />
          </button>
        )}
        <Icon name="window" size={14} />
        <span>
          {win.focused ? t('thisWindow', 'This window') : t('windowN', 'Window $1', [n])} · {plural(win.tabs.length, 'tabOne', '$1 tab', 'tabMany', '$1 tabs')}
        </span>
      </div>
      <ul className="live-tabs">
        {runs.map((r) => (r.groupId === -1 ? r.tabs.map((tab) => <LiveTabRow key={tab.id} tab={tab} />) : <LiveGroupBlock key={'g' + r.groupId} groupId={r.groupId} windowId={win.id} tabs={r.tabs} />))}
      </ul>
    </section>
  );
}

function LiveGroupBlock({ groupId, windowId, tabs }: { groupId: number; windowId: number; tabs: chrome.tabs.Tab[] }) {
  const dnd = useDragItem({ type: 'liveGroup', groupId, windowId }, null);
  const [info, setInfo] = useState<chrome.tabGroups.TabGroup | null>(null);
  useEffect(() => {
    chrome.tabGroups
      ?.get(groupId)
      .then(setInfo)
      .catch(() => setInfo(null));
  }, [groupId, tabs.length]);
  return (
    <li className="live-group" data-color={info?.color}>
      <div ref={dnd.setNodeRef} className="live-group-head" {...dnd.rowProps}>
        {dnd.handleProps && (
          <button {...dnd.handleProps} aria-label={t('dragTabGroup', 'Drag tab group $1', [info?.title || t('untitled', 'Untitled')])}>
            <Icon name="grip" size={14} />
          </button>
        )}
        <span className="live-group-dot" />
        <span>{info?.title || t('untitled', 'Untitled')}</span>
      </div>
      <ul>
        {tabs.map((tab) => (
          <LiveTabRow key={tab.id} tab={tab} />
        ))}
      </ul>
    </li>
  );
}

const LiveTabRow = memo(function LiveTabRow({ tab }: { tab: chrome.tabs.Tab }) {
  const lib = useLib();
  const dnd = useDragItem({ type: 'liveTab', tabId: tab.id!, tabIds: [tab.id!] }, null);
  const title = tab.title || tab.url || '';
  return (
    <li ref={dnd.setNodeRef} className={'live-tab' + (tab.active ? ' active' : '')} {...dnd.rowProps}>
      {dnd.handleProps && (
        <button {...dnd.handleProps} aria-label={t('dragTab', 'Drag $1', [title])}>
          <Icon name="grip" size={14} />
        </button>
      )}
      <Favicon url={tab.url ?? ''} show={lib.settings.showFavicons} />
      <button
        type="button"
        className="link-btn live-title"
        title={tab.url}
        onClick={() => {
          if (tab.id !== undefined) void chrome.tabs.update(tab.id, { active: true });
          if (tab.windowId !== undefined) void chrome.windows.update(tab.windowId, { focused: true });
        }}
      >
        {title}
      </button>
    </li>
  );
});
