/** Things the toolbar, command palette and keyboard shortcuts can trigger. */
import type { SaveMode } from '../../background/save';
import { t } from '../i18n';

export async function requestSave(mode: SaveMode, extra: { tabId?: number; title?: string; folderId?: string | null } = {}) {
  const res = (await chrome.runtime.sendMessage({ type: 'save', mode, ...extra })) as { ok: boolean; groupIds?: string[]; error?: string } | undefined;
  return res ?? { ok: false, error: t('errNoBackground', 'The extension’s background service didn’t answer. Try again.') };
}

export async function openSidePanel() {
  const win = await chrome.windows.getCurrent();
  if (win.id !== undefined) await chrome.sidePanel.open({ windowId: win.id });
}
