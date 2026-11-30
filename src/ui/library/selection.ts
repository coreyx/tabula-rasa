/** Click-to-select helpers shared by group cards and tab rows. */
import type { Id } from '../../core/model';
import type { Selection } from './context';

export type Kind = 'groups' | 'tabs';

/** Plain toggle; Shift extends a range from the last clicked item within `order`. */
export function nextSelection(sel: Selection, kind: Kind, id: Id, order: Id[], shift: boolean, anchor: Id | null): Selection {
  const other: Kind = kind === 'groups' ? 'tabs' : 'groups';
  const set = new Set(sel[kind]);
  if (shift && anchor && anchor !== id) {
    const a = order.indexOf(anchor);
    const b = order.indexOf(id);
    if (a >= 0 && b >= 0) {
      const [lo, hi] = a < b ? [a, b] : [b, a];
      for (let i = lo; i <= hi; i++) set.add(order[i]);
      return { [kind]: set, [other]: new Set<Id>() } as unknown as Selection;
    }
  }
  if (set.has(id)) set.delete(id);
  else set.add(id);
  // Groups and tabs aren't mixed in one selection: bulk actions differ.
  return { [kind]: set, [other]: new Set<Id>() } as unknown as Selection;
}

/** The ids a drag or action covers: the whole selection if the item is in it, otherwise just the item. */
export function idsFor(sel: Set<Id>, id: Id): Id[] {
  return sel.has(id) ? [...sel] : [id];
}

let anchor: Id | null = null;
export const selectionAnchor = {
  get: () => anchor,
  set: (id: Id | null) => {
    anchor = id;
  },
};
