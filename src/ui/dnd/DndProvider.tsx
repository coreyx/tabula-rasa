/**
 * One DndContext for the whole page. Every folder row, group card and tab row registers with useDragItem on every
 * render, so drag handles exist no matter which folder is selected, what is searched or how things are sorted.
 * (The reference extension's handles disappeared after switching folders; here nothing about dragging depends on view state.)
 *
 * Every element gets its own draggable and droppable id, even when several elements stand for the same thing (a
 * folder's row in the Folders pane and its chip above the group list). The drag-and-drop library keeps one element per
 * id, so shared ids let one element replace the other as a drop target. What an element stands for is carried in its
 * drag and drop data, never read back from its id.
 */
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { createContext, useCallback, useContext, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { t } from '../i18n';
import { accepts, dragKey, dropKey, positionFor, priority, type DragData, type DropData, type DropPosition, type DropTarget } from './types';

/** Pointer sensor that ignores presses on buttons, links and inputs (except the drag handle itself). */
class SmartPointerSensor extends PointerSensor {
  static override activators = [
    {
      eventName: 'onPointerDown' as const,
      handler: ({ nativeEvent: e }: { nativeEvent: PointerEvent }) => {
        if (e.button !== 0 || e.isPrimary === false) return false;
        const el = e.target as Element | null;
        if (!el?.closest) return true;
        if (el.closest('.drag-handle')) return true;
        return !el.closest('button, a, input, textarea, select, [contenteditable="true"], [data-no-drag]');
      },
    },
  ];
}

// ---- tiny external store for the drop indicator, so only the two affected rows re-render on drag move ----
/** The drop target under the pointer: `key` is the hovered element's own droppable id, so only that element lights up. */
type Indicator = { key: string; position: DropPosition; depth?: number } | null;
function createIndicatorStore() {
  let value: Indicator = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(v: Indicator) {
      if (v?.key === value?.key && v?.position === value?.position && v?.depth === value?.depth) return;
      value = v;
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

interface DndCtx {
  indicator: ReturnType<typeof createIndicatorStore>;
  active: DragData | null;
}
const Ctx = createContext<DndCtx | null>(null);

/**
 * Where the dragged item would land on the element registered as droppable `dropId`, or null while it isn't over that
 * element. Takes the element's own id rather than its drop data, so a second element for the same folder or group
 * doesn't light up with it.
 */
export function useDropIndicator(dropId: string | null): DropPosition | null {
  const ctx = useContext(Ctx);
  const key = dropId ?? '';
  return useSyncExternalStore(
    ctx ? ctx.indicator.subscribe : () => () => undefined,
    () => {
      const v = ctx?.indicator.get();
      return v && v.key === key ? v.position : null;
    },
  );
}

/**
 * The projected nesting depth for a before/after drop on the element registered as droppable `dropId`, when the drag
 * has one (folders in the tree).
 */
export function useDropDepth(dropId: string | null): number | null {
  const ctx = useContext(Ctx);
  const key = dropId ?? '';
  return useSyncExternalStore(
    ctx ? ctx.indicator.subscribe : () => () => undefined,
    () => {
      const v = ctx?.indicator.get();
      return v && v.key === key && v.depth !== undefined ? v.depth : null;
    },
  );
}

export function useActiveDrag(): DragData | null {
  return useContext(Ctx)?.active ?? null;
}

/**
 * Registers an element as draggable and/or a drop target. Returns refs and props for the row and its handle, plus the
 * drop highlight and projected nesting depth for this element alone. The handle is always rendered and always enabled.
 */
export function useDragItem(drag: DragData | null, drop: DropData | null) {
  // React's per-element id keeps this element's ids apart from any other element with the same drag or drop data.
  const uid = useId();
  const dropId = (drop ? dropKey(drop) : 'nodrop:' + (drag ? dragKey(drag) : '')) + '#' + uid;
  const d = useDraggable({ id: (drag ? dragKey(drag) : 'none:' + (drop ? dropKey(drop) : '')) + '#' + uid, data: drag ?? undefined, disabled: !drag });
  const dr = useDroppable({ id: dropId, data: drop ?? undefined, disabled: !drop });
  const indicator = useDropIndicator(drop ? dropId : null);
  const dropDepth = useDropDepth(drop ? dropId : null);
  const setNodeRef = useCallback(
    (el: HTMLElement | null) => {
      d.setNodeRef(el);
      dr.setNodeRef(el);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [d.setNodeRef, dr.setNodeRef],
  );
  const { onPointerDown, onKeyDown } = (d.listeners ?? {}) as { onPointerDown?: (e: unknown) => void; onKeyDown?: (e: unknown) => void };
  return {
    setNodeRef,
    isDragging: d.isDragging,
    indicator,
    /** Nesting depth a before/after folder drop on this element would give, or null when depth doesn't apply. */
    dropDepth,
    /** Spread on the row: pointer dragging from anywhere on the row (after 6px of movement). */
    rowProps: drag ? { onPointerDown } : {},
    /** Spread on the handle button: keyboard dragging (Space/Enter) plus ARIA. */
    handleProps: drag
      ? {
          ref: d.setActivatorNodeRef,
          ...d.attributes,
          onKeyDown,
          onPointerDown,
          className: 'drag-handle',
          type: 'button' as const,
        }
      : null,
  };
}

/** Same as useDragItem but drop-only (zones like "new group" or the end of a list), with its own per-element id. */
export function useDropZone(drop: DropData) {
  const dropId = dropKey(drop) + '#' + useId();
  const dr = useDroppable({ id: dropId, data: drop });
  const indicator = useDropIndicator(dropId);
  const active = useActiveDrag();
  return { setNodeRef: dr.setNodeRef, indicator, visible: !!active && accepts(active, drop) };
}

const center = (r: { left: number; top: number; width: number; height: number }) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

const collision: CollisionDetection = ({ active, collisionRect, droppableRects, droppableContainers, pointerCoordinates }) => {
  const a = active.data.current as DragData | undefined;
  if (!a) return [];
  const p = pointerCoordinates ?? center(collisionRect);
  let best: { id: string | number; prio: number; area: number } | null = null;
  for (const c of droppableContainers) {
    if (c.disabled) continue;
    const data = c.data.current as DropData | undefined;
    if (!data || !accepts(a, data)) continue;
    const r = droppableRects.get(c.id);
    if (!r) continue;
    if (p.x < r.left || p.x > r.right || p.y < r.top || p.y > r.bottom) continue;
    const prio = priority(data);
    const area = r.width * r.height;
    if (!best || prio > best.prio || (prio === best.prio && area < best.area)) best = { id: c.id, prio, area };
  }
  return best ? [{ id: best.id, data: { droppableContainer: droppableContainers.find((c) => c.id === best!.id) } }] : [];
};

function pointerY(e: DragMoveEvent | DragEndEvent): number {
  const ev = e.activatorEvent as PointerEvent | KeyboardEvent;
  if ('clientY' in ev && typeof ev.clientY === 'number') return ev.clientY + e.delta.y;
  const r = e.active.rect.current.translated;
  return r ? r.top + r.height / 2 : 0;
}

export function targetOf(e: DragMoveEvent | DragEndEvent): DropTarget | null {
  const a = e.active.data.current as DragData | undefined;
  const over = e.over;
  if (!a || !over) return null;
  const data = over.data.current as DropData | undefined;
  if (!data) return null;
  return { data, position: positionFor(a, data, pointerY(e), over.rect), dx: e.delta.x };
}

function describe(d: DragData | undefined): string {
  if (!d) return '';
  switch (d.type) {
    case 'folder':
      return t('a11yFolder', 'folder');
    case 'group':
      return d.ids.length > 1 ? t('a11yGroups', '$1 groups', [d.ids.length]) : t('a11yGroup', 'group');
    case 'tab':
      return d.ids.length > 1 ? t('a11yTabs', '$1 tabs', [d.ids.length]) : t('a11yTab', 'tab');
    default:
      return t('a11yOpenTabs', 'open tabs');
  }
}

export function DndProvider({
  children,
  onDrop,
  renderOverlay,
  describeTarget,
  projectDepth,
}: {
  children: ReactNode;
  onDrop: (active: DragData, target: DropTarget) => void;
  renderOverlay: (active: DragData) => ReactNode;
  describeTarget?: (target: DropTarget) => string;
  /** Nesting depth the drop would give, shown by indenting the drop line; null when depth doesn't apply. */
  projectDepth?: (active: DragData, target: DropTarget) => number | null;
}) {
  const indicator = useMemo(createIndicatorStore, []);
  const [active, setActive] = useState<DragData | null>(null);
  const lastTarget = useRef<DropTarget | null>(null);
  const sensors = useSensors(
    useSensor(SmartPointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );
  const onMove = useCallback(
    (e: DragMoveEvent) => {
      const target = targetOf(e);
      lastTarget.current = target;
      const a = e.active.data.current as DragData | undefined;
      const depth = target && a && projectDepth ? projectDepth(a, target) : null;
      // Keyed by the hovered element's own id, not its drop data, so a row and its chip never light up together.
      indicator.set(target && e.over ? { key: String(e.over.id), position: target.position, ...(depth === null ? {} : { depth }) } : null);
    },
    [indicator, projectDepth],
  );
  const end = useCallback(() => {
    indicator.set(null);
    setActive(null);
    lastTarget.current = null;
    document.body.classList.remove('is-dragging');
  }, [indicator]);

  const announcements: Announcements = {
    onDragStart: ({ active: a }) => t('a11yPicked', 'Picked up $1. Use the arrow keys to move, Space to drop, Escape to cancel.', [describe(a.data.current as DragData)]),
    onDragOver: () => {
      const tg = lastTarget.current;
      return tg && describeTarget ? describeTarget(tg) : t('a11yNoTarget', 'Not over a drop target.');
    },
    onDragEnd: ({ over }) => (over ? t('a11yDropped', 'Dropped.') : t('a11yCancelled', 'Cancelled.')),
    onDragCancel: () => t('a11yCancelled', 'Cancelled.'),
    onDragMove: () => undefined,
  };

  return (
    <Ctx.Provider value={{ indicator, active }}>
      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        measuring={{ droppable: { strategy: MeasuringStrategy.WhileDragging } }}
        autoScroll={{ threshold: { x: 0.1, y: 0.12 }, acceleration: 12 }}
        accessibility={{ announcements, screenReaderInstructions: { draggable: t('a11yInstructions', 'To move this item, press Space or Enter, use the arrow keys, then press Space or Enter again to drop it, or Escape to cancel.') } }}
        onDragStart={(e: DragStartEvent) => {
          setActive((e.active.data.current as DragData) ?? null);
          document.body.classList.add('is-dragging');
        }}
        onDragMove={onMove}
        onDragOver={onMove as never}
        onDragEnd={(e: DragEndEvent) => {
          const a = e.active.data.current as DragData | undefined;
          const target = targetOf(e) ?? null;
          end();
          if (a && target) onDrop(a, target);
        }}
        onDragCancel={end}
      >
        {children}
        <DragOverlay dropAnimation={null}>{active ? <div className="drag-overlay">{renderOverlay(active)}</div> : null}</DragOverlay>
      </DndContext>
    </Ctx.Provider>
  );
}
