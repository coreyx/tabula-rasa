/** The drag handle on the folder pane's right edge: resizes the pane by pointer or keyboard and saves the width. */
import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { clampSidebarWidth, SIDEBAR_DEFAULT, SIDEBAR_MIN, sidebarKeyStep, sidebarMaxFor } from './sidebarWidth';

interface Props {
  /** The saved pane width in pixels (the sidebarWidth setting). */
  width: number;
  /** Saves a new width. Called once per finished drag or key press, never on every pointer move. */
  onChange: (width: number) => void;
}

/** State of a drag in progress: the pane's left edge and the width shown so far. */
interface Drag {
  app: HTMLElement;
  left: number;
  width: number;
}

/**
 * A vertical separator straddling the folder pane's border. While dragging it writes the width straight into the
 * app grid's --sidebar-w variable, so a drag over a large library doesn't re-render the whole dashboard on every
 * move; the setting is saved once when the pointer is released.
 */
export function SidebarResizer({ width, onChange }: Props) {
  const [viewport, setViewport] = useState(() => window.innerWidth);
  const drag = useRef<Drag | null>(null);
  const handle = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onResize = () => setViewport(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // The width actually on screen: a narrow window caps the pane at half its width without changing the setting.
  const shown = clampSidebarWidth(width, viewport);
  const max = sidebarMaxFor(viewport);

  const finish = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    d.app.classList.remove('resizing');
    if (d.width !== shown) onChange(d.width);
  };

  return (
    <div
      ref={handle}
      role="separator"
      aria-orientation="vertical"
      aria-label={t('resizeFolderPane', 'Resize folder pane')}
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={max}
      aria-valuenow={shown}
      tabIndex={0}
      className="sidebar-resizer"
      title={t('resizeFolderPaneTip', 'Drag to resize. Double-click to reset.')}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const app = e.currentTarget.closest<HTMLElement>('.app');
        const pane = app?.querySelector<HTMLElement>('.sidebar');
        if (!app || !pane) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        app.classList.add('resizing');
        drag.current = { app, left: pane.getBoundingClientRect().left, width: shown };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const next = clampSidebarWidth(e.clientX - d.left, window.innerWidth);
        if (next === d.width) return;
        d.width = next;
        d.app.style.setProperty('--sidebar-w', next + 'px');
        handle.current?.setAttribute('aria-valuenow', String(next));
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onDoubleClick={() => onChange(SIDEBAR_DEFAULT)}
      onKeyDown={(e) => {
        const next = sidebarKeyStep(e.key, e.shiftKey, shown, viewport);
        if (next === null) return;
        e.preventDefault();
        if (next !== shown) onChange(next);
      }}
    />
  );
}
