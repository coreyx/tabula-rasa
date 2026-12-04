import { describe, expect, it } from 'vitest';
import {
  clampSidebarWidth,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  sidebarKeyStep,
  sidebarMaxFor,
} from '../sidebarWidth';

describe('folder pane width rules', () => {
  it('uses the setting range and default', () => {
    expect([SIDEBAR_MIN, SIDEBAR_MAX, SIDEBAR_DEFAULT]).toEqual([180, 600, 280]);
  });

  it('caps the pane at half the window, between the minimum and maximum', () => {
    expect(sidebarMaxFor(1920)).toBe(600);
    expect(sidebarMaxFor(1200)).toBe(600);
    expect(sidebarMaxFor(1000)).toBe(500);
    expect(sidebarMaxFor(701)).toBe(350);
    expect(sidebarMaxFor(360)).toBe(180);
    expect(sidebarMaxFor(300)).toBe(180);
  });

  it('clamps and rounds a requested width', () => {
    expect(clampSidebarWidth(100, 1280)).toBe(180);
    expect(clampSidebarWidth(900, 1280)).toBe(600);
    expect(clampSidebarWidth(300.6, 1280)).toBe(301);
    expect(clampSidebarWidth(500, 700)).toBe(350);
    expect(clampSidebarWidth(500, 200)).toBe(180);
  });

  it('steps with the arrow keys, further with Shift', () => {
    expect(sidebarKeyStep('ArrowRight', false, 280, 1280)).toBe(296);
    expect(sidebarKeyStep('ArrowLeft', false, 280, 1280)).toBe(264);
    expect(sidebarKeyStep('ArrowRight', true, 280, 1280)).toBe(344);
    expect(sidebarKeyStep('ArrowLeft', true, 280, 1280)).toBe(216);
  });

  it('stops at the ends when stepping', () => {
    expect(sidebarKeyStep('ArrowLeft', true, 190, 1280)).toBe(180);
    expect(sidebarKeyStep('ArrowRight', true, 590, 1280)).toBe(600);
    expect(sidebarKeyStep('ArrowRight', false, 350, 700)).toBe(350);
  });

  it('jumps to the narrowest and widest with Home and End', () => {
    expect(sidebarKeyStep('Home', false, 400, 1280)).toBe(180);
    expect(sidebarKeyStep('End', false, 200, 1280)).toBe(600);
    expect(sidebarKeyStep('End', true, 200, 900)).toBe(450);
  });

  it('ignores other keys', () => {
    expect(sidebarKeyStep('ArrowUp', false, 280, 1280)).toBeNull();
    expect(sidebarKeyStep('Enter', false, 280, 1280)).toBeNull();
    expect(sidebarKeyStep('a', true, 280, 1280)).toBeNull();
  });
});
