import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

interface Props {
  value: string;
  editing: boolean;
  onCommit: (value: string) => void;
  onCancel: () => void;
  multiline?: boolean;
  placeholder?: string;
  className?: string;
  ariaLabel: string;
  selectAll?: boolean;
}

/**
 * Edits a name in place. Enter saves, Esc cancels, blur saves. Multiline: Shift+Enter adds a newline.
 * Callers decide how editing starts (double-click, F2, Enter on focus, menu "Rename", right after create).
 */
export function InlineEdit({ value, editing, onCommit, onCancel, multiline, placeholder, className, ariaLabel, selectAll = true }: Props) {
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const done = useRef(false);

  useEffect(() => {
    if (editing) {
      setDraft(value);
      done.current = false;
      requestAnimationFrame(() => {
        ref.current?.focus();
        if (selectAll) ref.current?.select();
      });
    }
  }, [editing, value, selectAll]);

  if (!editing) return null;

  const commit = () => {
    if (done.current) return;
    done.current = true;
    if (draft !== value) onCommit(draft);
    else onCancel();
  };
  const cancel = () => {
    if (done.current) return;
    done.current = true;
    onCancel();
  };
  /**
   * After Enter or Esc the editor unmounts, which would drop focus to the page and strand keyboard users. Hand focus
   * back to the row or card that hosts the editor. Blur saves leave focus where the user moved it.
   */
  const returnFocus = () => {
    const host = ref.current?.parentElement?.closest<HTMLElement>('[tabindex]');
    if (!host) return;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (host.isConnected && (!active || active === document.body)) host.focus();
    });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      returnFocus();
      cancel();
    } else if (e.key === 'Enter' && !(multiline && e.shiftKey)) {
      e.preventDefault();
      returnFocus();
      commit();
    }
  };
  const common = {
    ref,
    value: draft,
    'aria-label': ariaLabel,
    placeholder,
    className: 'inline-edit ' + (className ?? ''),
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onKeyDown,
    onBlur: commit,
    onPointerDown: (e: { stopPropagation(): void }) => e.stopPropagation(),
    onClick: (e: { stopPropagation(): void }) => e.stopPropagation(),
    onDoubleClick: (e: { stopPropagation(): void }) => e.stopPropagation(),
  };
  return multiline ? <textarea rows={Math.min(8, Math.max(2, draft.split('\n').length))} {...common} /> : <input type="text" {...common} />;
}
