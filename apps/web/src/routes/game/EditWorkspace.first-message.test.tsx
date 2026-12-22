import { act, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import type { ComponentProps } from 'react';
import { EDITORS_ONLY_CHAT } from '../../features/build-chat/game-conversation-flag';
import type { StreamedChatMessage } from '../../features/build-chat/stream';
import { GameEditWorkspace } from './EditWorkspace';

let emitMessages: ((messages: StreamedChatMessage[]) => void) | undefined;
vi.mock('./EditConversation', () => ({
  EditConversation: ({ onMessages }: { onMessages?(jobId: string, messages: StreamedChatMessage[]): void }) => {
    emitMessages = (messages) => onMessages?.('job', messages);
    return null;
  },
}));

const conversation = {} as ComponentProps<typeof GameEditWorkspace>['conversation'];
const creatorMessage = (at: number) =>
  ({
    ...{ id: `m${at}`, job_id: 'job', actor: 'creator', kind: 'text', text: 'Add a lighthouse' },
    at: new Date(at).toISOString(),
  }) as StreamedChatMessage;

/* Kevin 2026-12-20 (#3499): the chat drawer doesn't exist until a single message is sent; only the message bar shows. */
it('shows only the message bar until the creator sends, then opens the drawer', () => {
  render(<GameEditWorkspace game={<div />} conversation={conversation} editing barUntilSent />);
  const chat = document.getElementById('edit-chat')!;
  expect(chat).toBeVisible();
  expect(chat).toHaveClass('library-composer');
  expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
  act(() => emitMessages!([creatorMessage(Date.now() + 1_000)]));
  expect(chat).toBeVisible();
  expect(chat).not.toHaveClass('library-composer');
  expect(screen.getByRole('button', { name: 'Chat' })).toHaveAttribute('aria-expanded', 'true');
});

it('keeps the bar, switched off, for someone who may not chat (#3791)', async () => {
  render(
    <GameEditWorkspace
      game={<div />}
      conversation={conversation}
      editing
      barUntilSent
      chatDisabledReason={EDITORS_ONLY_CHAT}
    />,
  );
  expect(document.getElementById('edit-chat')).toBeVisible();
  const box = document.querySelector<ComposerElement>('aiur-composer')!;
  await waitFor(() => expect(box.disabled).toBe(true));
  expect(box).toHaveAttribute('placeholder', EDITORS_ONLY_CHAT);
});

it('keeps the usual bubble when the creator already sent a message before the page opened', () => {
  render(<GameEditWorkspace game={<div />} conversation={conversation} editing barUntilSent />);
  act(() => emitMessages!([creatorMessage(Date.now() - 60_000)]));
  const bubble = screen.getByRole('button', { name: 'Chat' });
  expect(bubble).toHaveAttribute('aria-expanded', 'false');
  expect(document.getElementById('edit-chat')).not.toBeVisible();
});
