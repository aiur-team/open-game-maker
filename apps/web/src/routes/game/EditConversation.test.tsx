import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { buildChatJob } from '../../features/build-chat/test-fixtures';
import { EditConversation } from './EditConversation';
import { GameEditWorkspace } from './EditWorkspace';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));
vi.mock('../../lib/api/client', () => ({ api: vi.fn().mockResolvedValue({ configuredRoutes: null }) }));
vi.mock('../../features/build-chat/Chat', () => ({
  Chat: ({ dictationTarget, headerActions }: { dictationTarget?: object; headerActions?: ReactNode }) => (
    <>
      <output>{JSON.stringify(dictationTarget)}</output>
      <textarea aria-label="Draft" />
      {headerActions}
    </>
  ),
}));

it('authorizes transcription against the game before a build job exists', () => {
  render(<EditConversation gameId="game" branchId="main" title="Game" onAdmitted={() => {}} reading="inline" />);
  expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual({
    kind: 'edit',
    game_id: 'game',
    creator_id: 'creator',
    session_id: expect.any(String),
  });
});

it('dismisses the portaled settings sheet when the editor becomes a hidden underlay', () => {
  const queryClient = new QueryClient();
  const conversation = {
    gameId: 'game',
    branchId: 'main',
    title: 'Game',
    onAdmitted: () => {},
    reading: 'inline' as const,
    job: buildChatJob(),
  };
  const workspace = (suspendEditorPortals = false) => (
    <QueryClientProvider client={queryClient}>
      <GameEditWorkspace
        editing
        game={<div />}
        conversation={conversation}
        suspendEditorPortals={suspendEditorPortals}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(workspace());
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  const draft = screen.getByRole('textbox', { name: 'Draft' });
  fireEvent.change(draft, { target: { value: 'Keep the draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Model and effort settings' }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();

  rerender(workspace(true));
  expect(screen.queryByRole('dialog')).toBeNull();

  rerender(workspace());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(draft);
  expect(draft).toHaveValue('Keep the draft');
});
