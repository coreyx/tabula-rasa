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

describe('save each window as its own group', () => {
  it('is on by default, also for settings saved before it existed', () => {
    expect(DEFAULT_SETTINGS.groupByWindow).toBe(true);
    expect(normalizeSettings(undefined).groupByWindow).toBe(true);
    expect(normalizeSettings({ closeOnSave: false }).groupByWindow).toBe(true);
  });

  it('keeps a stored choice and ignores a value that is not true or false', () => {
    expect(normalizeSettings({ groupByWindow: false }).groupByWindow).toBe(false);
    expect(normalizeSettings({ groupByWindow: true }).groupByWindow).toBe(true);
    expect(normalizeSettings({ groupByWindow: 'no' }).groupByWindow).toBe(true);
    expect(normalizeSettings({ groupByWindow: 0 }).groupByWindow).toBe(true);
  });
});

describe('saving incognito tabs', () => {
  it('is off by default, also for settings saved before it existed', () => {
    expect(DEFAULT_SETTINGS.incognitoSaving).toBe('off');
    expect(normalizeSettings(undefined).incognitoSaving).toBe('off');
    expect(normalizeSettings({ closeOnSave: false }).incognitoSaving).toBe('off');
  });

  it('keeps each valid mode', () => {
    for (const mode of ['off', 'ask', 'auto'] as const) expect(normalizeSettings({ incognitoSaving: mode }).incognitoSaving).toBe(mode);
  });

  it('falls back to off for a stored value it does not know', () => {
    for (const bad of ['always', true, 1, null, ['auto']]) expect(normalizeSettings({ incognitoSaving: bad }).incognitoSaving).toBe('off');
  });
});

describe('agent access settings', () => {
  it('are off with 20 snapshots by default, also for settings saved before they existed (AC 1.1)', () => {
    expect(DEFAULT_SETTINGS.agentAccess).toBe('off');
    expect(DEFAULT_SETTINGS.agentSnapshotLimit).toBe(20);
    const old = normalizeSettings({ toolbarAction: 'save', snapshotLimit: 30 });
    expect(old.agentAccess).toBe('off');
    expect(old.agentSnapshotLimit).toBe(20);
    expect(old.snapshotLimit).toBe(30);
  });

  it('keep a valid level and reject anything else', () => {
    expect(normalizeSettings({ agentAccess: 'read' }).agentAccess).toBe('read');
    expect(normalizeSettings({ agentAccess: 'write' }).agentAccess).toBe('write');
    expect(normalizeSettings({ agentAccess: 'admin' }).agentAccess).toBe('off');
    expect(normalizeSettings({ agentAccess: true }).agentAccess).toBe('off');
  });

  it('clamp the snapshot limit to 5..100', () => {
    expect(normalizeSettings({ agentSnapshotLimit: 1 }).agentSnapshotLimit).toBe(5);
    expect(normalizeSettings({ agentSnapshotLimit: 500 }).agentSnapshotLimit).toBe(100);
    expect(normalizeSettings({ agentSnapshotLimit: 42.4 }).agentSnapshotLimit).toBe(42);
    expect(normalizeSettings({ agentSnapshotLimit: Number.NaN }).agentSnapshotLimit).toBe(20);
  });
});
