import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './Icon';

export type MenuItem =
  | {
      label: string;
      icon?: IconName;
      onSelect?: () => void;
      danger?: boolean;
      disabled?: boolean;
      checked?: boolean;
      shortcut?: string;
      submenu?: MenuItem[];
    }
  | 'separator';

type Anchor = { x: number; y: number } | HTMLElement;

interface MenuApi {
  open: (items: MenuItem[], anchor: Anchor, label?: string) => void;
  close: () => void;
}

const Ctx = createContext<MenuApi>({ open: () => undefined, close: () => undefined });
export const useMenu = () => useContext(Ctx);

export function MenuProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ items: MenuItem[]; anchor: Anchor; label?: string; returnFocus: Element | null } | null>(null);
  const open = useCallback((items: MenuItem[], anchor: Anchor, label?: string) => {
    setState({ items, anchor, label, returnFocus: document.activeElement });
  }, []);
  const close = useCallback(() => {
    setState((s) => {
      if (s?.returnFocus instanceof HTMLElement) requestAnimationFrame(() => (s.returnFocus as HTMLElement).focus());
      return null;
    });
  }, []);
  return (
    <Ctx.Provider value={{ open, close }}>
      {children}
      {state && createPortal(<MenuPopup items={state.items} anchor={state.anchor} label={state.label} onClose={close} />, document.body)}
    </Ctx.Provider>
  );
}

function MenuPopup({ items, anchor, label, onClose, level = 0 }: { items: MenuItem[]; anchor: Anchor; label?: string; onClose: () => void; level?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: -9999, top: -9999 });
  const [active, setActive] = useState(-1);
  const [sub, setSub] = useState<{ index: number; el: HTMLElement } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth || 220;
    const h = el.offsetHeight || 200;
    let x: number;
    let y: number;
    if (anchor instanceof HTMLElement) {
      const r = anchor.getBoundingClientRect();
      if (level > 0) {
        x = r.right;
        y = r.top;
      } else {
        x = r.left;
        y = r.bottom + 4;
      }
    } else {
      x = anchor.x;
      y = anchor.y;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (x + w > vw - 8) x = Math.max(8, level > 0 && anchor instanceof HTMLElement ? anchor.getBoundingClientRect().left - w : vw - w - 8);
    if (y + h > vh - 8) y = Math.max(8, vh - h - 8);
    setPos({ left: x, top: y });
    el.focus();
  }, [anchor, level]);

  useEffect(() => {
    if (level > 0) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.menu')) onClose();
    };
    const onBlur = () => onClose();
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onBlur);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onBlur);
    };
  }, [onClose, level]);

  const enabled = items.map((it, i) => (it !== 'separator' && !it.disabled ? i : -1)).filter((i) => i >= 0);
  const move = (d: number) => {
    if (!enabled.length) return;
    const cur = enabled.indexOf(active);
    setActive(enabled[(cur + d + enabled.length) % enabled.length]);
  };
  const choose = (i: number, el?: HTMLElement | null) => {
    const it = items[i];
    if (it === 'separator' || it.disabled) return;
    if (it.submenu) {
      if (el) setSub({ index: i, el });
      return;
    }
    onClose();
    it.onSelect?.();
  };

  useEffect(() => {
    if (active >= 0) (ref.current?.querySelector(`[data-index="${active}"]`) as HTMLElement | null)?.focus();
  }, [active]);

  return (
    <>
      <div
        ref={ref}
        className="menu"
        role="menu"
        aria-label={label}
        tabIndex={-1}
        style={{ left: pos.left, top: pos.top }}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
          else if (e.key === 'Home') { e.preventDefault(); setActive(enabled[0] ?? -1); }
          else if (e.key === 'End') { e.preventDefault(); setActive(enabled.at(-1) ?? -1); }
          else if (e.key === 'Escape' || (e.key === 'ArrowLeft' && level > 0)) { e.preventDefault(); onClose(); }
          else if ((e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') && active >= 0) {
            e.preventDefault();
            const el = ref.current?.querySelector(`[data-index="${active}"]`) as HTMLElement | null;
            if (e.key !== 'ArrowRight' || (items[active] as { submenu?: unknown }).submenu) choose(active, el);
          } else if (e.key === 'Tab') { e.preventDefault(); onClose(); }
          else if (e.key.length === 1) {
            const k = e.key.toLowerCase();
            const i = items.findIndex((it, idx) => it !== 'separator' && !it.disabled && idx > active && it.label.toLowerCase().startsWith(k));
            const j = i >= 0 ? i : items.findIndex((it) => it !== 'separator' && !it.disabled && it.label.toLowerCase().startsWith(k));
            if (j >= 0) setActive(j);
          }
        }}
      >
        {items.map((it, i) =>
          it === 'separator' ? (
            <div key={i} className="menu-sep" role="separator" />
          ) : (
            <button
              key={i}
              type="button"
              role={it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
              aria-checked={it.checked}
              aria-haspopup={it.submenu ? 'menu' : undefined}
              aria-expanded={it.submenu ? sub?.index === i : undefined}
              data-index={i}
              tabIndex={-1}
              disabled={it.disabled}
              className={'menu-item' + (it.danger ? ' danger' : '') + (active === i ? ' active' : '')}
              onPointerEnter={(e) => {
                setActive(i);
                if (it.submenu) setSub({ index: i, el: e.currentTarget });
                else setSub(null);
              }}
              onClick={(e) => choose(i, e.currentTarget)}
            >
              <span className="menu-icon">{it.checked ? <Icon name="check" /> : it.icon ? <Icon name={it.icon} /> : null}</span>
              <span className="menu-label">{it.label}</span>
              {it.shortcut && <kbd className="menu-kbd">{it.shortcut}</kbd>}
              {it.submenu && <Icon name="chevronRight" size={14} />}
            </button>
          ),
        )}
      </div>
      {sub && (items[sub.index] as { submenu?: MenuItem[] }).submenu && (
        <MenuPopup
          items={(items[sub.index] as { submenu: MenuItem[] }).submenu}
          anchor={sub.el}
          level={level + 1}
          onClose={() => {
            setSub(null);
            onClose();
          }}
        />
      )}
    </>
  );
}
