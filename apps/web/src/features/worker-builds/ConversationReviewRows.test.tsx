import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { DecisionRow } from './ConversationReviewRows';
import { HistoricalReviewCard } from './HistoricalReviewCard';

afterEach(cleanup);

it.each([
  ['Looks right', 'done', 'Thumbs up'],
  ['Thumbs down', 'fail', 'Thumbs down'],
  ['Needs work', 'wait', undefined],
] as const)('renders the %s outcome in the thread and request list', (choice, tone, label) => {
  const view = render(
    <>
      <DecisionRow title="Earlier review" choice={choice} />
      <DecisionRow title="Earlier review" choice={choice} image="/still.png" inList onToggle={() => {}} />
    </>,
  );
  expect(view.container.querySelectorAll(`.pill.${tone}`)).toHaveLength(2);
  if (label) {
    expect(screen.getAllByRole('img', { name: new RegExp(label, 'i') })).toHaveLength(2);
    expect(screen.getByRole('button', { name: `Open past request: Earlier review, ${label}` })).toBeVisible();
  } else expect(screen.getAllByText('Needs changes')).toHaveLength(2);
  expect(view.container.querySelector('.request-past img')).toHaveAttribute('src', '/still.png');
});

// A review of a sound has no picture; a bare tick or "Question" says nothing about which game it was for.
it('shows the game’s cover for a request without a picture', () => {
  const view = render(
    <>
      <DecisionRow title="Boss music" choice="Looks right" cover="/cover.png" />
      <DecisionRow title="Boss music" choice="Looks right" cover="/cover.png" inList onToggle={() => {}} />
      <DecisionRow title="Forest road" choice="Looks right" image="/still.png" cover="/cover.png" />
    </>,
  );
  expect([...view.container.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual([
    '/cover.png',
    '/cover.png',
    '/still.png',
  ]);
});

it('displays the note stored beside a liked option in historical review', () => {
  render(
    <HistoricalReviewCard
      title="Earlier review"
      rowKey="answer"
      entry={{
        id: 'a',
        game_id: 'game',
        job_id: null,
        ticket: '12',
        command_id: 'c',
        decision_id: 'd',
        title: 'Earlier review',
        question: 'Earlier review',
        option_id: 'first',
        likes: [{ option_id: 'first', label: 'First', note: 'Keep the lighting' }],
        dislikes: [],
        notes: null,
        at: '2026-01-01T00:00:00Z',
      }}
    />,
  );
  expect(screen.getByText('Keep the lighting')).toBeVisible();
});
