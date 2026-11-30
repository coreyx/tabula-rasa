import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';

export function Dialog({
  title,
  children,
  onClose,
  footer,
  wide,
  labelledBy,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  wide?: boolean;
  labelledBy?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, textarea, select, button:not(.dialog-x), [tabindex="0"]');
    (first ?? ref.current)?.focus();
    return () => prev?.focus?.();
  }, []);
  return createPortal(
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        className={'dialog' + (wide ? ' wide' : '')}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy ?? 'dialog-title'}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
          if (e.key === 'Tab') {
            const f = [...(ref.current?.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex="0"]') ?? [])].filter(
              (x) => !x.hasAttribute('disabled'),
            );
            if (!f.length) return;
            if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1)!.focus(); }
            else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
          }
        }}
      >
        <header className="dialog-head">
          <h2 id={labelledBy ?? 'dialog-title'}>{title}</h2>
          <button type="button" className="icon-btn dialog-x" aria-label={t('close', 'Close')} onClick={onClose}>
            ×
          </button>
        </header>
        <div className="dialog-body">{children}</div>
        {footer && <footer className="dialog-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

/** Promise-based confirm for the two irreversible actions (delete all, import replace). */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger,
  onResult,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onResult: (ok: boolean) => void;
}) {
  return (
    <Dialog
      title={title}
      onClose={() => onResult(false)}
      footer={
        <>
          <button type="button" className="btn" onClick={() => onResult(false)}>
            {t('cancel', 'Cancel')}
          </button>
          <button type="button" className={'btn ' + (danger ? 'btn-danger' : 'btn-primary')} onClick={() => onResult(true)}>
            {confirmLabel}
          </button>
        </>
      }
    >
      <p>{message}</p>
    </Dialog>
  );
}
