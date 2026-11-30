/** Ctrl/Cmd+K: jump to a folder, find a saved tab, or run a command (REQ-10). */
import { useMemo, useState } from 'react';
import { folderPath } from '../../core/model';
import { foldText, searchTabs } from '../../core/search';
import { Dialog } from '../components/Dialog';
import { Icon, type IconName } from '../components/Icon';
import { t } from '../i18n';
import { useActions } from '../library/actions';
import { useLib } from '../library/context';

export interface PaletteCommand {
  id: string;
  label: string;
  icon: IconName;
  shortcut?: string;
  run: () => void;
}

interface Row {
  key: string;
  icon: IconName;
  label: string;
  hint?: string;
  run: () => void;
}

export function CommandPalette({ commands, onClose }: { commands: PaletteCommand[]; onClose: () => void }) {
  const lib = useLib();
  const actions = useActions();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const fq = foldText(q.trim());

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const m = (s: string) => !fq || foldText(s).includes(fq);
    for (const c of commands) if (m(c.label)) out.push({ key: 'c:' + c.id, icon: c.icon, label: c.label, hint: c.shortcut, run: c.run });
    for (const f of Object.values(lib.state.folders)) {
      const path = folderPath(lib.state, f.id).map((x) => x.name).join(' / ');
      if (fq && m(path)) out.push({ key: 'f:' + f.id, icon: 'folder', label: path, hint: t('goToFolder', 'Folder'), run: () => lib.setFolder(f.id) });
    }
    if (fq)
      for (const hit of searchTabs(lib.state, q.trim(), 20))
        out.push({ key: 't:' + hit.tab.id, icon: 'link', label: hit.tab.title || hit.tab.url, hint: hit.group.title || t('untitled', 'Untitled'), run: () => void actions.openTab(hit.tab.id) });
    return out.slice(0, 60);
  }, [commands, lib, fq, q, actions]);

  const choose = (r: Row | undefined) => {
    if (!r) return;
    onClose();
    r.run();
  };

  return (
    <Dialog title={t('commandPalette', 'Commands and search')} onClose={onClose}>
      <input
        className="picker-input"
        type="search"
        autoFocus
        value={q}
        placeholder={t('palettePh', 'Type a command, folder or tab')}
        aria-label={t('commandPalette', 'Commands and search')}
        aria-controls="palette-list"
        aria-activedescendant={rows[active] ? 'pal-' + rows[active].key : undefined}
        onChange={(e) => (setQ(e.target.value), setActive(0))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(rows.length - 1, a + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          else if (e.key === 'Enter') { e.preventDefault(); choose(rows[active]); }
        }}
      />
      <ul className="picker-list" id="palette-list" role="listbox">
        {rows.map((r, i) => (
          <li key={r.key} id={'pal-' + r.key} role="option" aria-selected={i === active} className={'picker-item' + (i === active ? ' active' : '')} onPointerEnter={() => setActive(i)} onClick={() => choose(r)}>
            <Icon name={r.icon} />
            <span className="picker-label">{r.label}</span>
            {r.hint && <span className="picker-hint">{r.hint}</span>}
          </li>
        ))}
        {!rows.length && <li className="muted pad">{t('noMatches', 'No matches')}</li>}
      </ul>
    </Dialog>
  );
}
