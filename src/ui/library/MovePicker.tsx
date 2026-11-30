/** "Move to…" picker: searchable list of destinations, with inline "create folder" / "new group". */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { descendantFolderIds, folderPath, type Id, type LibraryState } from '../../core/model';
import { foldText } from '../../core/search';
import { Dialog } from '../components/Dialog';
import { Icon, type IconName } from '../components/Icon';
import { t } from '../i18n';
import { useActions } from './actions';
import { useLib } from './context';

type Request = { kind: 'folder'; id: Id } | { kind: 'groups'; ids: Id[] } | { kind: 'tabs'; ids: Id[] };

interface PickerApi {
  pickFolderDestination: (id: Id) => void;
  pickGroupsDestination: (ids: Id[]) => void;
  pickTabsDestination: (ids: Id[]) => void;
}
const Ctx = createContext<PickerApi>({ pickFolderDestination: () => undefined, pickGroupsDestination: () => undefined, pickTabsDestination: () => undefined });
export const useMovePicker = () => useContext(Ctx);

export function MovePickerProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<Request | null>(null);
  const api = useMemo<PickerApi>(
    () => ({
      pickFolderDestination: (id) => setReq({ kind: 'folder', id }),
      pickGroupsDestination: (ids) => setReq({ kind: 'groups', ids }),
      pickTabsDestination: (ids) => setReq({ kind: 'tabs', ids }),
    }),
    [],
  );
  return (
    <Ctx.Provider value={api}>
      {children}
      {req && <Picker req={req} onClose={() => setReq(null)} />}
    </Ctx.Provider>
  );
}

interface Option {
  key: string;
  icon: IconName;
  label: string;
  hint?: string;
  run: () => Promise<unknown> | void;
}

function folderOptions(state: LibraryState, exclude: Set<Id>): { id: Id; label: string }[] {
  return Object.values(state.folders)
    .filter((f) => !exclude.has(f.id))
    .map((f) => ({ id: f.id, label: folderPath(state, f.id).map((x) => x.name).join(' / ') }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }));
}

function Picker({ req, onClose }: { req: Request; onClose: () => void }) {
  const lib = useLib();
  const actions = useActions();
  const { state } = lib;
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const fq = foldText(q.trim());

  const options = useMemo<Option[]>(() => {
    const out: Option[] = [];
    const match = (s: string) => !fq || foldText(s).includes(fq);
    const currentFolder = lib.folder !== 'all' && lib.folder !== 'unfiled' ? lib.folder : null;
    if (req.kind === 'folder') {
      const exclude = descendantFolderIds(state, req.id);
      if (state.folders[req.id]?.parentId !== null && match(t('topLevel', 'Top level')))
        out.push({ key: 'root', icon: 'layers', label: t('topLevel', 'Top level'), run: () => actions.moveFolder(req.id, null) });
      for (const f of folderOptions(state, exclude)) if (match(f.label)) out.push({ key: f.id, icon: 'folder', label: f.label, run: () => actions.moveFolder(req.id, f.id) });
      if (q.trim())
        out.push({
          key: 'new',
          icon: 'folderPlus',
          label: t('createFolderNamed', 'Create folder “$1” and move there', [q.trim()]),
          run: async () => {
            const id = await actions.createFolder(null, q.trim(), { edit: false });
            if (id) await actions.moveFolder(req.id, id);
          },
        });
    } else if (req.kind === 'groups') {
      if (match(t('unfiled', 'Unfiled'))) out.push({ key: 'unfiled', icon: 'inbox', label: t('unfiled', 'Unfiled'), run: () => actions.moveGroups(req.ids, null, 0) });
      for (const f of folderOptions(state, new Set())) if (match(f.label)) out.push({ key: f.id, icon: 'folder', label: f.label, run: () => actions.moveGroups(req.ids, f.id, 0) });
      if (q.trim())
        out.push({
          key: 'new',
          icon: 'folderPlus',
          label: t('createFolderNamed', 'Create folder “$1” and move there', [q.trim()]),
          run: async () => {
            const id = await actions.createFolder(null, q.trim(), { edit: false });
            if (id) await actions.moveGroups(req.ids, id, 0);
          },
        });
    } else {
      out.push({
        key: 'newgroup',
        icon: 'plus',
        label: q.trim() ? t('newGroupNamed', 'New group “$1”', [q.trim()]) : t('newGroup', 'New group'),
        hint: currentFolder ? actions.folderLabel(currentFolder) : t('unfiled', 'Unfiled'),
        run: () => actions.tabsToNewGroup(req.ids, currentFolder, q.trim() || undefined),
      });
      const groups = Object.values(state.groups)
        .filter((g) => match(g.title || t('untitled', 'Untitled')) || (g.folderId && match(state.folders[g.folderId]?.name ?? '')))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 200);
      for (const g of groups)
        out.push({
          key: g.id,
          icon: 'layers',
          label: g.title || t('untitled', 'Untitled'),
          hint: actions.folderLabel(g.folderId),
          run: () => actions.moveTabs(req.ids, g.id),
        });
    }
    return out;
  }, [req, state, fq, q, actions, lib.folder]);

  const choose = useCallback(
    async (o: Option | undefined) => {
      if (!o) return;
      onClose();
      await o.run();
    },
    [onClose],
  );

  const title =
    req.kind === 'folder'
      ? t('moveFolderTitle', 'Move folder to…')
      : req.kind === 'groups'
        ? req.ids.length === 1
          ? t('moveGroupTitle', 'Move group to…')
          : t('moveGroupsTitle', 'Move $1 groups to…', [req.ids.length])
        : req.ids.length === 1
          ? t('moveTabTitle', 'Move tab to…')
          : t('moveTabsTitle', 'Move $1 tabs to…', [req.ids.length]);

  return (
    <Dialog title={title} onClose={onClose}>
      <input
        className="picker-input"
        type="search"
        autoFocus
        value={q}
        placeholder={req.kind === 'tabs' ? t('pickGroupPh', 'Type to find a group or name a new one') : t('pickFolderPh', 'Type to find or create a folder')}
        aria-label={title}
        aria-controls="picker-list"
        aria-activedescendant={options[active] ? 'pick-' + options[active].key : undefined}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          else if (e.key === 'Enter') { e.preventDefault(); void choose(options[active]); }
        }}
      />
      <ul className="picker-list" id="picker-list" role="listbox">
        {options.map((o, i) => (
          <li
            key={o.key}
            id={'pick-' + o.key}
            role="option"
            aria-selected={i === active}
            className={'picker-item' + (i === active ? ' active' : '')}
            onPointerEnter={() => setActive(i)}
            onClick={() => void choose(o)}
          >
            <Icon name={o.icon} />
            <span className="picker-label">{o.label}</span>
            {o.hint && <span className="picker-hint">{o.hint}</span>}
          </li>
        ))}
        {!options.length && <li className="muted pad">{t('noMatches', 'No matches')}</li>}
      </ul>
    </Dialog>
  );
}
