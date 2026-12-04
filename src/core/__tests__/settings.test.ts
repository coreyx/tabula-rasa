import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings } from '../settings';

describe('toolbar click default', () => {
  it('opens the save menu by default', () => {
    expect(DEFAULT_SETTINGS.toolbarAction).toBe('popup');
    expect(normalizeSettings(undefined).toolbarAction).toBe('popup');
    expect(normalizeSettings({}).toolbarAction).toBe('popup');
  });

  it('keeps a stored choice', () => {
    // Every settings save writes every field, so a stored value can't be told apart from a deliberate one and is kept.
    expect(normalizeSettings({ toolbarAction: 'save' }).toolbarAction).toBe('save');
    expect(normalizeSettings({ toolbarAction: 'dashboard' }).toolbarAction).toBe('dashboard');
  });

  it('falls back to the save menu for an unknown stored value', () => {
    expect(normalizeSettings({ toolbarAction: 'explode' }).toolbarAction).toBe('popup');
  });
});
