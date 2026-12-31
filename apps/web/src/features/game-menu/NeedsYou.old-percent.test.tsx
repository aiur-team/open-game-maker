import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { NeedsYou } from './NeedsYou';

// #3934: a task whose agent last reported over 30 minutes ago keeps its number, muted.
it.each([false, true])('mutes an old percent in the task menu (old: %s)', (old) => {
  render(
    <NeedsYou
      workers={[{ ticket: 'g1:42', title: 'Forest road', percent: 40, etaSeconds: null, state: 'in-progress', old }]}
      reviews={[]}
      commands={[]}
      targets={[]}
      decisions={[]}
      directCommands={[]}
      sessions={[]}
      scopeContext={{ gameId: 'g1' }}
      gameTitles={new Map([['g1', 'Blobs']])}
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      onQuestions={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /^Requests, /u }));
  const card = screen.getByRole('button', { name: /^Forest road/u });
  expect(card.querySelector('.ogm-work-card-percent')).toHaveAttribute('data-tone', old ? 'wait' : 'work');
});
