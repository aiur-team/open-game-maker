import { destroy, getCurrentFocusKey, init } from '@noriginmedia/norigin-spatial-navigation';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { buildChatJob } from '../../features/build-chat/test-fixtures';
import { EditConversation } from './EditConversation';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));
vi.mock('../../features/build-chat/Chat', () => ({
  Chat: ({
    dictationTarget,
    conversationVoiceTarget,
    editor,
    job,
    jobId,
  }: {
    dictationTarget?: unknown;
    conversationVoiceTarget?: unknown;
    editor: { open: boolean; header: ReactNode };
    job?: { id: string };
    jobId?: string;
  }) => (
    <>
      {editor.open && editor.header}
      <output aria-label="Dictation target">{JSON.stringify(dictationTarget)}</output>
      <output aria-label="Conversation target">{JSON.stringify({ voice: conversationVoiceTarget, job, jobId })}</output>
    </>
  ),
}));

it('authorizes transcription against the game before a build job exists', () => {
  render(
    <EditConversation
      gameId="game"
      branchId="main"
      title="Game"
      onAdmitted={() => {}}
      reading="inline"
      view={{ open: false, docked: false, unread: false, threadId: 'thread', onOpen() {}, onClose() {} }}
    />,
  );
  expect(JSON.parse(screen.getByRole('status', { name: 'Dictation target' }).textContent!)).toEqual({
    kind: 'edit',
    game_id: 'game',
    creator_id: 'creator',
    session_id: expect.any(String),
  });
});

it('uses the admitted job across chat and voice while the job list is stale', () => {
  render(
    <MemoryRouter>
      <EditConversation
        gameId="game"
        branchId="main"
        title="Game"
        job={buildChatJob({ id: 'previous' })}
        admittedJobId="new-job"
        onAdmitted={() => {}}
        reading="inline"
        view={{ open: true, docked: false, unread: false, threadId: 'thread', onOpen() {}, onClose() {} }}
      />
    </MemoryRouter>,
  );

  expect(JSON.parse(screen.getByRole('status', { name: 'Dictation target' }).textContent!)).toMatchObject({
    job_id: 'new-job',
  });
  expect(JSON.parse(screen.getByRole('status', { name: 'Conversation target' }).textContent!)).toEqual({
    jobId: 'new-job',
    voice: expect.objectContaining({ job_id: 'new-job' }),
  });
  expect(screen.getByRole('heading', { name: 'Game' })).toBeVisible();
});

it('joins spatial focus and allows Enter on the conversation activity link', () => {
  init({ shouldFocusDOMNode: true });
  try {
    render(
      <MemoryRouter>
        <EditConversation
          gameId="game"
          branchId="main"
          title="Game"
          onAdmitted={() => {}}
          reading="inline"
          view={{ open: true, docked: false, unread: false, threadId: 'thread', onOpen() {}, onClose() {} }}
        />
      </MemoryRouter>,
    );
    act(() => screen.getByRole('button', { name: 'Minimise' }).focus());
    const minimiseFocusKey = getCurrentFocusKey();
    const activity = screen.getByRole('link', { name: 'All conversations' });
    act(() => activity.focus());

    expect(fireEvent.keyDown(activity, { key: 'Enter' })).toBe(true);
    expect(getCurrentFocusKey()).not.toBe(minimiseFocusKey);
  } finally {
    cleanup();
    destroy();
  }
});
