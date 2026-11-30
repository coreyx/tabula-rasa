import { emptyState, type LibraryState, type SavedTab } from '../model';
import { createFolder, createGroup } from '../ops';

let n = 0;
export const tab = (url = `https://site${++n}.example/`, title = `Tab ${n}`): SavedTab => ({ id: `t${n}-${Math.random().toString(36).slice(2, 7)}`, url, title });

/** Library with folders A (with child A1) and B, and groups g1,g2 in A, g3 in B, g4 unfiled. */
export function sample(): LibraryState {
  let s = emptyState();
  s = createFolder(s, { id: 'A', name: 'Alpha', createdAt: 1 });
  s = createFolder(s, { id: 'B', name: 'Beta', createdAt: 2 });
  s = createFolder(s, { id: 'A1', name: 'Alpha child', parentId: 'A', createdAt: 3 });
  s = createGroup(s, { id: 'g1', title: 'One', folderId: 'A', tabs: [tab('https://a.com/', 'a'), tab('https://b.com/', 'b')], createdAt: 10 });
  s = createGroup(s, { id: 'g2', title: 'Two', folderId: 'A', tabs: [tab('https://c.com/', 'c')], createdAt: 11 });
  s = createGroup(s, { id: 'g3', title: 'Three', folderId: 'B', tabs: [tab('https://d.com/', 'd')], createdAt: 12 });
  s = createGroup(s, { id: 'g4', title: 'Four', folderId: null, tabs: [tab('https://e.com/', 'e')], createdAt: 13 });
  return s;
}
