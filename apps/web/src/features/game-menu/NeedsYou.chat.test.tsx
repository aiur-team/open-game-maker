import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CreatorCommand } from '@ogm/contracts/browser';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { queryClient } from '../../app/query';
import { command as fixture } from '../worker-builds/command-review-fixture';
import type { ConversationTarget } from '../worker-builds/TicketConversation';
import type { WorkerReview } from '../worker-builds/useWorkerReviews';
import { NeedsYou } from './NeedsYou';
import { loadAllWindows } from '../../test/load-screens';

beforeAll(loadAllWindows);

vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(async () => ({ reviews: [], rounds: [], scenes: [] })),
}));
/* The task's window, down to its request card and the window's own hold on half-made reviews. */
vi.mock('../worker-builds/TicketConversation', async () => {
  const { useTicketReviewLayout } = await import('../worker-builds/TicketReviewLayout');
  const { ReviewCommandCard } = await import('../worker-builds/ReviewCommandCard');
  return {
    TicketConversation: ({ ticket, onClose }: { ticket: ConversationTarget; onClose(): void }) => {
      const layout = useTicketReviewLayout('chat', () => {}, ticket.reviewKey);
      return (
        <div role="dialog" aria-label={ticket.title}>
          <button onClick={onClose}>Back to the list</button>
          <ReviewCommandCard
            command={command}
            onAnswered={() => {}}
            {...layout.draftProps('window', ticket.reviewKey!)}
          />
        </div>
      );
    },
  };
});

const command: CreatorCommand = { ...fixture, title: 'Castle', question: 'Which gate?', pick: 'many' };
const round: WorkerReview = {
  kind: 'round',
  gameId: 'g',
  round: {
    id: 'r1',
    round: 1,
    ticket: '12',
    question: 'Which gate?',
    media: [
      { id: 'one', kind: 'still', url: '/one.png' },
      { id: 'two', kind: 'still', url: '/two.png' },
    ],
  },
};

afterEach(() => {
  cleanup();
  queryClient.clear();
  sessionStorage.clear();
});

function list(props: Partial<Parameters<typeof NeedsYou>[0]>) {
  const onClose = vi.fn();
  const element = (more: typeof props) => (
    <QueryClientProvider client={queryClient}>
      <NeedsYou
        workers={[]}
        reviews={[]}
        commands={[]}
        targets={[]}
        decisions={[]}
        directCommands={[]}
        sessions={[]}
        scopeContext={{ gameId: 'g' }}
        gameTitles={new Map([['g', 'Helm']])}
        readOnlyReviewGames={[]}
        authorizedGames={['g']}
        creatorId="owner"
        error={false}
        incomplete={false}
        onQuestions={() => {}}
        onOpenChange={(open) => !open && onClose()}
        {...more}
      />
    </QueryClientProvider>
  );
  const view = render(element(props));
  fireEvent.click(screen.getByRole('button', { name: /^Requests, /u }));
  fireEvent.click(screen.getByRole('button', { name: /^Which gate\?/u }));
  return { onClose, update: (more: typeof props) => view.rerender(element(more)) };
}
const card = () => within(screen.getByRole('article', { name: 'Which gate?' }));

it('takes a half-made review into the chat and brings it back', () => {
  list({ commands: [command] });
  fireEvent.click(card().getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.change(card().getByRole('textbox', { name: 'Review note' }), { target: { value: 'Wider' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show in chat' }));

  // `card()` also proves that the list doesn't keep a second one of the same request behind the window.
  expect(screen.getByRole('dialog', { name: 'Castle' })).toBeVisible();
  expect(card().getByRole('button', { name: 'A, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  expect(card().getByRole('textbox', { name: 'Review note' })).toHaveValue('Wider');
  fireEvent.change(card().getByRole('textbox', { name: 'Review note' }), { target: { value: 'Wider, and lit' } });

  fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
  expect(screen.queryByRole('dialog', { name: 'Castle' })).toBeNull();
  expect(card().getByRole('button', { name: 'A, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  expect(card().getByRole('textbox', { name: 'Review note' })).toHaveValue('Wider, and lit');
});

// Answering in the chat takes the request off the list, and the creator may still be reading or writing there.
it('leaves the chat open when its request has left the list', async () => {
  const { update } = list({ commands: [command] });
  fireEvent.click(screen.getByRole('button', { name: 'Show in chat' }));
  update({ commands: [] });
  expect(screen.getByRole('dialog', { name: 'Castle' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
  expect(screen.queryByRole('dialog', { name: 'Castle' })).toBeNull();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus());
});

it('keeps an open request open once its Command is known', () => {
  const { update } = list({ reviews: [round] });
  fireEvent.click(card().getByRole('button', { name: 'B, thumbs up' }));
  update({
    reviews: [{ ...round, taskCommand: { ...command, review_round_id: 'r1' } }],
  });
  expect(card().getByRole('button', { name: 'B, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
});

it('folds an open request on Escape before it closes the list', () => {
  const { onClose } = list({ commands: [command] });
  const escape = () => fireEvent.keyDown(screen.getByRole('button', { name: 'Close' }), { key: 'Escape' });
  escape();
  expect(screen.queryByRole('article', { name: 'Which gate?' })).toBeNull();
  expect(screen.getByRole('button', { name: /^Which gate\?/u })).toBeVisible();
  expect(onClose).not.toHaveBeenCalled();
  escape();
  expect(onClose).toHaveBeenCalledOnce();
});
