import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n';

export interface ToastOptions {
  /** Show an Undo button that calls this. */
  onUndo?: () => void;
  action?: { label: string; run: () => void };
  kind?: 'info' | 'error' | 'success';
  timeout?: number;
}
interface ToastItem extends ToastOptions {
  id: number;
  message: string;
}

const Ctx = createContext<(message: string, opts?: ToastOptions) => void>(() => undefined);
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const show = useCallback((message: string, opts: ToastOptions = {}) => {
    const id = next.current++;
    setItems((xs) => [...xs.slice(-2), { id, message, ...opts }]);
  }, []);
  return (
    <Ctx.Provider value={show}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((it) => (
          <Toast key={it.id} item={it} onDone={() => dismiss(it.id)} />
        ))}
      </div>
    </Ctx.Provider>
  );
}

function Toast({ item, onDone }: { item: ToastItem; onDone: () => void }) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const id = setTimeout(onDone, item.timeout ?? (item.onUndo ? 8000 : 4000));
    return () => clearTimeout(id);
  }, [paused, item, onDone]);
  return (
    <div
      className={'toast ' + (item.kind ?? 'info')}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="toast-msg">{item.message}</span>
      {item.onUndo && (
        <button
          type="button"
          className="btn btn-sm btn-ghost-inverse"
          onClick={() => {
            item.onUndo!();
            onDone();
          }}
        >
          {t('undo', 'Undo')}
        </button>
      )}
      {item.action && (
        <button
          type="button"
          className="btn btn-sm btn-ghost-inverse"
          onClick={() => {
            item.action!.run();
            onDone();
          }}
        >
          {item.action.label}
        </button>
      )}
      <button type="button" className="icon-btn toast-close" aria-label={t('dismiss', 'Dismiss')} onClick={onDone}>
        ×
      </button>
    </div>
  );
}
