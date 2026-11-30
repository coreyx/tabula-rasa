/** Shared page bootstrap: load the library store, then render. Shows a plain error if storage can't be read. */
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { getStore, type Store } from '../core/store';
import { t } from '../ui/i18n';
import '../ui/styles/theme.css';
import '../ui/styles/app.css';

export async function boot(render: (store: Store) => ReactNode) {
  const el = document.getElementById('root')!;
  const root = createRoot(el);
  const store = getStore();
  try {
    await store.load();
  } catch (e) {
    console.error('Tabula Rasa: could not load the library', e);
    root.render(
      <div className="empty-state" role="alert" style={{ margin: 24 }}>
        <strong>{t('loadFailed', 'Tabula Rasa couldn’t read its saved data.')}</strong>
        <p className="muted">{t('loadFailedHint', 'Nothing was changed. Try reloading this page; if it keeps happening, restore a backup from Settings.')}</p>
        <button type="button" className="btn" onClick={() => location.reload()}>
          {t('reload', 'Reload')}
        </button>
      </div>,
    );
    return;
  }
  root.render(<StrictMode>{render(store)}</StrictMode>);
}
