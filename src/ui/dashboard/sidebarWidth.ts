/** Width rules for the dashboard's folder pane, kept pure so the drag handle and its tests share them. */
import { DEFAULT_SETTINGS, SIDEBAR_WIDTH_RANGE } from '../../core/settings';

export const SIDEBAR_MIN = SIDEBAR_WIDTH_RANGE[0];
export const SIDEBAR_MAX = SIDEBAR_WIDTH_RANGE[1];
export const SIDEBAR_DEFAULT = DEFAULT_SETTINGS.sidebarWidth;

/** Width change for one arrow key press, and with Shift held. */
const STEP = 16;
const BIG_STEP = 64;

/**
 * Largest pane width shown in a window of the given width. The pane never takes more than half the window, so
 * the saved groups keep room on narrow screens, but it is never squeezed below the minimum either.
 */
export function sidebarMaxFor(viewportWidth: number): number {
  return Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.floor(viewportWidth / 2)));
}

/** Rounds a requested width to whole pixels and keeps it between the minimum and the window's maximum. */
export function clampSidebarWidth(width: number, viewportWidth: number): number {
  return Math.min(sidebarMaxFor(viewportWidth), Math.max(SIDEBAR_MIN, Math.round(width)));
}

/**
 * The new width after a key press on the resize handle: arrows step by 16px (64px with Shift), Home and End jump
 * to the narrowest and widest allowed. Returns null for keys the handle doesn't use, so they keep their default.
 */
export function sidebarKeyStep(key: string, shiftKey: boolean, width: number, viewportWidth: number): number | null {
  const step = shiftKey ? BIG_STEP : STEP;
  switch (key) {
    case 'ArrowLeft':
      return clampSidebarWidth(width - step, viewportWidth);
    case 'ArrowRight':
      return clampSidebarWidth(width + step, viewportWidth);
    case 'Home':
      return SIDEBAR_MIN;
    case 'End':
      return sidebarMaxFor(viewportWidth);
    default:
      return null;
  }
}
