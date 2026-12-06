import { Dialog } from '../components/Dialog';
import { t } from '../i18n';

const mod = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl';

export function ShortcutsHelp({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ['/', t('scSearch', 'Search')],
    [mod + '+K', t('scPalette', 'Commands and search')],
    [mod + '+Z', t('scUndo', 'Undo')],
    [mod + '+Shift+Z', t('scRedo', 'Redo')],
    ['J / K', t('scNextPrev', 'Next or previous group')],
    ['Enter', t('scRestore', 'Restore group, or open tab')],
    ['X / Space', t('scSelect', 'Select (Shift for a range)')],
    ['F2', t('scRename', 'Rename')],
    ['N', t('scNote', 'Edit note')],
    ['S / L', t('scStarLock', 'Star or lock')],
    ['M', t('scMove', 'Move to…')],
    ['D', t('scDuplicate', 'Duplicate tab')],
    ['Del', t('scDelete', 'Delete')],
    ['Space ' + t('scOnHandle', 'on a handle'), t('scKeyDrag', 'Pick up, move with arrows, Space to drop')],
    ['Alt+↑ / Alt+↓', t('scFolderOrder', 'Reorder folder (in the sidebar)')],
    ['Alt+→ / Alt+←', t('scFolderNest', 'Nest or un-nest folder')],
    ['Esc', t('scEscape', 'Clear selection, close dialogs')],
    ['?', t('scHelp', 'This list')],
  ];
  return (
    <Dialog title={t('shortcuts', 'Keyboard shortcuts')} onClose={onClose}>
      <table className="shortcuts">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <th scope="row">
                <kbd>{k}</kbd>
              </th>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}
