import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { AiurComposer } from '../build-chat/AiurComposer';
import { decodeReply } from './ticket-reply';
import { ReviewLayoutContext, TicketComposerDock, useTicketReviewLayout } from './TicketReviewLayout';

vi.mock('../build-chat/AiurComposer', () => ({ AiurComposer: vi.fn(() => null) }));

const quote = { key: 'review:doors', text: 'Do these doors fit?' };

function renderDock(composer: ComponentProps<typeof AiurComposer>) {
  function Dock() {
    const layout = useTicketReviewLayout('chat', () => {}, undefined, quote);
    return (
      <ReviewLayoutContext.Provider value={layout}>
        <TicketComposerDock composer={composer} />
      </ReviewLayoutContext.Provider>
    );
  }
  render(<Dock />);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('keeps a failed reply, then forwards the postText receipt on retry', async () => {
  const receipt = { id: 'sent' };
  const postText = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(receipt);
  renderDock({ jobId: 'ticket', postText });
  const props = vi.mocked(AiurComposer).mock.lastCall![0];
  expect(props.submitDraft).toBeUndefined();
  await act(async () => {
    await expect(props.postText!('ticket', 'Yes', ['image'])).rejects.toThrow('Offline');
  });
  expect(screen.getByRole('button', { name: 'Cancel reply' })).toBeVisible();
  await act(async () => {
    await expect(props.postText!('ticket', 'Yes', ['image'])).resolves.toBe(receipt);
  });
  expect(decodeReply(postText.mock.lastCall![1])).toEqual({ quote, text: 'Yes' });
  expect(postText.mock.lastCall![2]).toEqual(['image']);
  expect(screen.queryByRole('button', { name: 'Cancel reply' })).toBeNull();
});

it('encodes a submitDraft reply and preserves the original draft and attachments', async () => {
  const submitDraft = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(undefined);
  const attachments = [{ name: 'door.png', file: new File(['image'], 'door.png') }];
  renderDock({ jobId: 'ticket', submitDraft });
  const props = vi.mocked(AiurComposer).mock.lastCall![0];
  expect(props.postText).toBeUndefined();
  await act(async () => {
    await expect(props.submitDraft!('Asset IDs: door\nYes', attachments, ' Yes ')).rejects.toThrow('Offline');
  });
  expect(screen.getByRole('button', { name: 'Cancel reply' })).toBeVisible();
  await act(async () => {
    await props.submitDraft!('Asset IDs: door\nYes', attachments, ' Yes ');
  });
  expect(decodeReply(submitDraft.mock.lastCall![0])).toEqual({ quote, text: 'Asset IDs: door\nYes' });
  expect(submitDraft.mock.lastCall!.slice(1)).toEqual([attachments, ' Yes ']);
  expect(screen.queryByRole('button', { name: 'Cancel reply' })).toBeNull();
});

it('moves an expanded past request from the ticket list to the chat', () => {
  const { result } = renderHook(() => useTicketReviewLayout('ticket', () => {}));
  act(() => result.current.setExpandedList(quote.key));
  act(() => result.current.showInChat(quote.key));
  expect(result.current.expandedList).toBeUndefined();
  expect(result.current.expandedPast).toBe(quote.key);
  expect(result.current.collapsed).toBe(true);
});

it('cancels an unresolved history jump when sending returns to the latest message', () => {
  const { result } = renderHook(() => useTicketReviewLayout('chat', () => {}));
  act(() => result.current.showInChat(quote.key));
  expect(result.current.jump).toBe(quote.key);
  act(() => result.current.followLatest());
  expect(result.current.jump).toBeUndefined();
  expect(result.current.latestRequest).toBe(1);
});
