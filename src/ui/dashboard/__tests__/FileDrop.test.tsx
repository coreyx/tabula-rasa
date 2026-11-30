import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Store, stateToKeys } from '../../../core/store';
import { resetSettingsCache } from '../../hooks';
import { sampleState } from '../../__tests__/fixture';
import { Dashboard } from '../Dashboard';
import { FileDropOverlay } from '../FileDrop';

/** Fires a window drag event carrying the given types and files (jsdom has no DataTransfer). */
function drag(type: string, types: string[], files: File[] = []) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'dataTransfer', { value: { types, files, dropEffect: 'none' } });
  act(() => {
    window.dispatchEvent(e);
  });
  return e;
}

const file = () => new File(['https://one.example/ | One\nhttps://two.example/ | Two\n'], 'tabs.txt', { type: 'text/plain' });

describe('FileDropOverlay', () => {
  it('shows while a file is dragged over the page and hands over the dropped file', () => {
    const onFile = vi.fn();
    render(<FileDropOverlay onFile={onFile} />);
    expect(screen.queryByText('Drop the file to import it')).toBeNull();
    const enter = drag('dragenter', ['Files']);
    expect(enter.defaultPrevented).toBe(true);
    expect(screen.getByText('Drop the file to import it')).toBeInTheDocument();
    expect(drag('dragover', ['Files']).defaultPrevented).toBe(true);
    const f = file();
    const drop = drag('drop', ['Files'], [f]);
    expect(drop.defaultPrevented).toBe(true); // stops Chrome from opening the file instead
    expect(onFile).toHaveBeenCalledWith(f);
    expect(screen.queryByText('Drop the file to import it')).toBeNull();
  });

  it('hides only once the drag has left the page, not when it crosses child elements', () => {
    render(<FileDropOverlay onFile={() => undefined} />);
    drag('dragenter', ['Files']);
    drag('dragenter', ['Files']);
    drag('dragleave', ['Files']);
    expect(screen.getByText('Drop the file to import it')).toBeInTheDocument();
    drag('dragleave', ['Files']);
    expect(screen.queryByText('Drop the file to import it')).toBeNull();
  });

  it('ignores drags that carry no files, such as moving a saved tab', () => {
    const onFile = vi.fn();
    render(<FileDropOverlay onFile={onFile} />);
    expect(drag('dragenter', ['text/plain']).defaultPrevented).toBe(false);
    expect(screen.queryByText('Drop the file to import it')).toBeNull();
    drag('drop', ['text/plain']);
    expect(onFile).not.toHaveBeenCalled();
  });
});

describe('dropping a file on the dashboard', () => {
  afterEach(() => {
    location.hash = '';
  });

  it('opens Import and export with the file already previewed', async () => {
    await chrome.storage.local.set(stateToKeys(sampleState()));
    resetSettingsCache();
    const store = new Store();
    await store.load();
    render(<Dashboard store={store} />);
    await screen.findByRole('navigation', { name: /folders/i });
    drag('dragenter', ['Files']);
    drag('drop', ['Files'], [file()]);
    await act(async () => {
      fireEvent(window, new HashChangeEvent('hashchange'));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(location.hash).toBe('#/import');
    expect(await screen.findByText('tabs.txt')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Import 1 group' })).toBeInTheDocument();
  });
});
