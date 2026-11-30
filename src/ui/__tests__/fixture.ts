import { emptyState, type LibraryState, type SavedTab } from '../../core/model';
import { createFolder, createGroup } from '../../core/ops';

export const tab = (id: string, url = `https://${id}.example.com/`, extra: Partial<SavedTab> = {}): SavedTab => ({ id, url, title: id.toUpperCase(), ...extra });

/**
 * Work (Sub) and Home folders; groups:
 *  g1 "Alpha" in Work: a1 a2      g2 "Beta" in Work: b1      g3 "Gamma" in Sub: c1 (starred)
 *  g4 "Delta" in Home: d1          g5 "Epsilon" unfiled, starred: e1 e2
 */
export function sampleState(): LibraryState {
  let s = emptyState();
  s = createFolder(s, { id: 'work', name: 'Work' });
  s = createFolder(s, { id: 'home', name: 'Home' });
  s = createFolder(s, { id: 'sub', name: 'Sub', parentId: 'work' });
  s = createGroup(s, { id: 'g2', title: 'Beta', folderId: 'work', tabs: [tab('b1')], createdAt: 2 });
  s = createGroup(s, { id: 'g1', title: 'Alpha', folderId: 'work', tabs: [tab('a1'), tab('a2')], createdAt: 1 });
  s = createGroup(s, { id: 'g3', title: 'Gamma', folderId: 'sub', tabs: [tab('c1', undefined, { starred: true })], createdAt: 3 });
  s = createGroup(s, { id: 'g4', title: 'Delta', folderId: 'home', tabs: [tab('d1')], createdAt: 4 });
  s = createGroup(s, { id: 'g5', title: 'Epsilon', folderId: null, tabs: [tab('e1'), tab('e2')], createdAt: 5, starred: true });
  return s;
}
