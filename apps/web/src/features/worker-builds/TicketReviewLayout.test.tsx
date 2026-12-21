import { act, cleanup, render, screen } from '@testing-library/react';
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
