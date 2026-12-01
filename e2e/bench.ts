/** The 20,000-tab benchmark library (REQ-26): 1,000 groups of 20 tabs across 50 folders, as raw storage keys. */
export function benchLibrary(groups = 1000, perGroup = 20): Record<string, unknown> {
  const folders: Record<string, unknown> = {};
  for (let f = 0; f < 50; f++) folders['f' + f] = { id: 'f' + f, name: 'Folder ' + f, parentId: null, order: f, createdAt: 1 };
  const keys: Record<string, unknown> = { core: { version: 1, folders, tags: {}, deletedDefaultTags: [] } };
  for (let g = 0; g < groups; g++) {
    const tabs = [];
    for (let t = 0; t < perGroup; t++) tabs.push({ id: `t${g}_${t}`, url: `https://site${t % 97}.example.com/page/${g}/${t}`, title: `Article ${g}-${t} about topic ${(g * t) % 311}` });
    keys['g:g' + g] = { id: 'g' + g, title: 'Group ' + g, folderId: 'f' + (g % 50), order: g, createdAt: g, updatedAt: g, tagIds: [], tabs };
  }
  return keys;
}
