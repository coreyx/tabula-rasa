import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SidebarResizer } from '../SidebarResizer';

/** Renders the handle inside an app grid with a folder pane, keeping the width in state like the dashboard does. */
function setup(initial = 280, onSave = vi.fn()) {
  function Harness() {
    const [w, setW] = useState(initial);
    return (
      <div className="app" data-testid="app" style={{ '--sidebar-w': w + 'px' } as React.CSSProperties}>
        <nav className="sidebar" />
        <SidebarResizer
          width={w}
          onChange={(v) => {
            onSave(v);
            setW(v);
          }}
        />
      </div>
    );
  }
  render(<Harness />);
  const sep = screen.getByRole('separator', { name: 'Resize folder pane' });
  return { sep, onSave, app: screen.getByTestId('app') };
}

const setViewport = (w: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
  fireEvent(window, new Event('resize'));
};

describe('SidebarResizer', () => {
  afterEach(() => setViewport(1024));

  it('is a focusable vertical separator with its width range', () => {
    setViewport(1280);
    const { sep } = setup(300);
    expect(sep).toHaveAttribute('aria-orientation', 'vertical');
    expect(sep).toHaveAttribute('tabindex', '0');
    expect(sep).toHaveAttribute('aria-valuemin', '180');
    expect(sep).toHaveAttribute('aria-valuemax', '600');
    expect(sep).toHaveAttribute('aria-valuenow', '300');
    expect(sep).toHaveAttribute('title', 'Drag to resize. Double-click to reset.');
  });

  it('shows the half-window cap on a narrow window without saving it', () => {
    setViewport(1280);
    const { sep, onSave } = setup(600);
    setViewport(700);
    expect(sep).toHaveAttribute('aria-valuemax', '350');
    expect(sep).toHaveAttribute('aria-valuenow', '350');
    setViewport(1280);
    expect(sep).toHaveAttribute('aria-valuenow', '600');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('steps with the keyboard and saves each step', () => {
    setViewport(1280);
    const { sep, onSave } = setup(280);
    fireEvent.keyDown(sep, { key: 'ArrowLeft' });
    fireEvent.keyDown(sep, { key: 'ArrowLeft' });
    expect(sep).toHaveAttribute('aria-valuenow', '248');
    fireEvent.keyDown(sep, { key: 'ArrowRight', shiftKey: true });
    expect(sep).toHaveAttribute('aria-valuenow', '312');
    fireEvent.keyDown(sep, { key: 'Home' });
    expect(sep).toHaveAttribute('aria-valuenow', '180');
    fireEvent.keyDown(sep, { key: 'Home' });
    fireEvent.keyDown(sep, { key: 'End' });
    expect(sep).toHaveAttribute('aria-valuenow', '600');
    expect(onSave.mock.calls.map((c) => c[0])).toEqual([264, 248, 312, 180, 600]);
  });

  it('leaves other keys alone', () => {
    const { sep, onSave } = setup(280);
    const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    sep.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('resets to the default width on double-click', () => {
    const { sep, onSave } = setup(450);
    fireEvent.doubleClick(sep);
    expect(onSave).toHaveBeenCalledWith(280);
    expect(sep).toHaveAttribute('aria-valuenow', '280');
  });

  it('follows the pointer while dragging and saves once on release', () => {
    setViewport(1280);
    const { sep, onSave, app } = setup(280);
    fireEvent.pointerDown(sep, { button: 0, pointerId: 1, clientX: 280 });
    expect(app).toHaveClass('resizing');
    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 330 });
    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 380 });
    expect(app.style.getPropertyValue('--sidebar-w')).toBe('380px');
    expect(sep).toHaveAttribute('aria-valuenow', '380');
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.pointerUp(sep, { pointerId: 1, clientX: 380 });
    expect(app).not.toHaveClass('resizing');
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(380);
  });

  it('stops a drag at both ends', () => {
    setViewport(1280);
    const { sep, onSave } = setup(280);
    fireEvent.pointerDown(sep, { button: 0, pointerId: 1, clientX: 280 });
    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 20 });
    expect(sep).toHaveAttribute('aria-valuenow', '180');
    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 1200 });
    expect(sep).toHaveAttribute('aria-valuenow', '600');
    fireEvent.pointerCancel(sep, { pointerId: 1 });
    expect(onSave).toHaveBeenCalledWith(600);
  });

  it('saves nothing for a click without movement, and ignores other buttons', () => {
    const { sep, onSave, app } = setup(280);
    fireEvent.pointerDown(sep, { button: 2, pointerId: 1, clientX: 280 });
    expect(app).not.toHaveClass('resizing');
    fireEvent.pointerMove(sep, { pointerId: 1, clientX: 400 });
    fireEvent.pointerDown(sep, { button: 0, pointerId: 1, clientX: 280 });
    fireEvent.pointerUp(sep, { pointerId: 1, clientX: 280 });
    expect(onSave).not.toHaveBeenCalled();
  });
});
