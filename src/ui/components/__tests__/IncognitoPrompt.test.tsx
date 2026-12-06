/**
 * The incognito question banner: renders nothing while no question is waiting, shows the count with "Save them" and
 * "Leave open" when one is, sends the right answer for the right id, and follows changes made by the service worker.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { INCOGNITO_NOTIFICATION_PREFIX } from '../../../background/common';
import { IncognitoPrompt } from '../IncognitoPrompt';

type Pending = { id: string; count: number };

/** What the fake service worker answers, and every message the banner sent it. */
let pending: Pending[];
let sent: { type: string; id?: string }[];

beforeEach(() => {
  pending = [];
  sent = [];
  chrome.runtime.sendMessage = (async (msg: { type: string; id?: string }) => {
    if (msg.type === 'incognitoPending') return { ok: true, pending };
    sent.push(msg);
    // Answering removes the question, as the service worker does.
    pending = pending.filter((p) => p.id !== msg.id);
    return { ok: true };
  }) as typeof chrome.runtime.sendMessage;
});

describe('incognito prompt', () => {
  it('uses the same key prefix as the service worker', async () => {
    // The banner repeats the prefix instead of importing it; this keeps the two from drifting apart.
    pending = [{ id: INCOGNITO_NOTIFICATION_PREFIX + '1', count: 1 }];
    render(<IncognitoPrompt />);
    await screen.findByRole('alert');
    pending = [{ id: INCOGNITO_NOTIFICATION_PREFIX + '1', count: 2 }];
    await act(async () => {
      await chrome.storage.session.set({ [INCOGNITO_NOTIFICATION_PREFIX + '1']: { tabIds: [1, 2] } });
    });
    expect(await screen.findByText('2 incognito tabs weren’t saved.')).toBeInTheDocument();
  });

  it('renders nothing while no question is waiting', async () => {
    const { container } = render(<IncognitoPrompt />);
    await waitFor(() => expect(sent).toEqual([]));
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the count and both buttons', async () => {
    pending = [{ id: 'tr-incognito:1', count: 3 }];
    render(<IncognitoPrompt />);
    expect(await screen.findByText('3 incognito tabs weren’t saved.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save them' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave open' })).toBeInTheDocument();
  });

  it('says "1 incognito tab" for a single tab', async () => {
    pending = [{ id: 'tr-incognito:1', count: 1 }];
    render(<IncognitoPrompt />);
    expect(await screen.findByText('1 incognito tab wasn’t saved.')).toBeInTheDocument();
  });

  it('confirms the question that was clicked, and then goes away', async () => {
    pending = [
      { id: 'tr-incognito:1', count: 1 },
      { id: 'tr-incognito:2', count: 2 },
    ];
    const user = userEvent.setup();
    render(<IncognitoPrompt />);
    const buttons = await screen.findAllByRole('button', { name: 'Save them' });
    await user.click(buttons[1]);
    expect(sent).toEqual([{ type: 'incognitoConfirm', id: 'tr-incognito:2' }]);
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1));
    expect(screen.getByText('1 incognito tab wasn’t saved.')).toBeInTheDocument();
  });

  it('dismisses with "Leave open"', async () => {
    pending = [{ id: 'tr-incognito:1', count: 2 }];
    const user = userEvent.setup();
    const { container } = render(<IncognitoPrompt />);
    await user.click(await screen.findByRole('button', { name: 'Leave open' }));
    expect(sent).toEqual([{ type: 'incognitoDismiss', id: 'tr-incognito:1' }]);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('refreshes when the service worker stores a new question', async () => {
    const { container } = render(<IncognitoPrompt />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    pending = [{ id: 'tr-incognito:9', count: 4 }];
    await act(async () => {
      await chrome.storage.session.set({ 'tr-incognito:9': { tabIds: [1, 2, 3, 4] } });
    });
    expect(await screen.findByText('4 incognito tabs weren’t saved.')).toBeInTheDocument();
  });

  it('shows nothing when the service worker can’t be reached', async () => {
    chrome.runtime.sendMessage = (async () => {
      throw new Error('no receiver');
    }) as typeof chrome.runtime.sendMessage;
    const { container } = render(<IncognitoPrompt />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
