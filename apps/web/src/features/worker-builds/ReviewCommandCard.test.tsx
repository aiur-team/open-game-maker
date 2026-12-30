import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '../../app/query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CreatorCommand } from '@ogm/contracts';
import { ReviewCommandCard, type ReviewCommandCardProps } from './ReviewCommandCard';
import { rawControls } from '../../test/library-controls';
import { ApiError } from '../../lib/api/client';
import { command } from './command-review-fixture';

const api = vi.hoisted(() => vi.fn().mockResolvedValue({ status: 'answered' }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));
const getEditorScenes = vi.hoisted(() => vi.fn().mockResolvedValue({ scenes: [] }));
vi.mock('../editor/api', () => ({ getEditorScenes }));
vi.mock('../../lib/api/session', async (original) => ({
  ...(await original<typeof import('../../lib/api/session')>()),
  useSession: () => ({ data: { user: { id: 'creator' }, session: { id: 'session' } } }),
}));
afterEach(() => {
  cleanup();
  queryClient.clear();
  api.mockClear();
});
const card = (props: Partial<ReviewCommandCardProps> = {}) => (
  <QueryClientProvider client={queryClient}>
    <ReviewCommandCard command={command} onAnswered={() => {}} {...props} />
  </QueryClientProvider>
);
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
const vote = (letter: string) => fireEvent.click(screen.getByRole('button', { name: `${letter}, thumbs up` }));
const note = (value: string) => fireEvent.change(screen.getByLabelText('Review note'), { target: { value } });
const again = () => fireEvent.click(screen.getByRole('button', { name: 'Ask for another round' }));
const open = (letter: string, label: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Open ${letter}: ${label}` }));
  return screen.getByRole('dialog', { name: label });
};
const answer = (json: object, path = '/games/g/commands/d/answer') =>
  waitFor(() =>
    expect(api).toHaveBeenCalledWith(path, expect.objectContaining({ method: 'POST', reauthenticate: true, json })),
  );

it('keeps re-review on a note-only answer', async () => {
  render(card());
  expect(screen.queryByRole('button', { name: 'Send review' })).toBeNull();
  note('Adjust the color');
  again();
  send();
  await answer({
    option_id: 'a',
    version: 2,
    review: { likes: [], dislikes: [], notes: 'Adjust the color', reReview: true },
  });
});

it('shows the approved Play pill only after the exact live generation is checked', async () => {
  let finish!: (value: unknown) => void;
  api.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const url = `${window.location.origin}/live/demo/42?scenario=yard`;
  const generation = '00000000-0000-0000-0000-000000000000';
  render(card({ command: { ...command, play_url: url } }));
  /* The card doesn't yet know, so it doesn't call the link unchecked. */
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Play' })).toBeNull();
  await waitFor(() => expect(api).toHaveBeenCalledWith(`/games/g/review-play-check?url=${encodeURIComponent(url)}`));
  finish({ state: 'pass', generation });
  const play = await screen.findByRole('link', { name: 'Play' });
  expect(play).toHaveClass('btn', 'sm');
  expect(play).toHaveAttribute('href', `${url}&generation=${generation}`);
});

it('keeps a checked re-review with a liked option', async () => {
  render(card());
  again();
  vote('A');
  send();
  await answer({ option_id: 'a', version: 2, review: { likes: ['a'], dislikes: [], reReview: true } });
});

it('sends a pick inline and shows the approved icon after saving', async () => {
  const onAnswered = vi.fn();
  render(card({ onAnswered }));
  vote('B');
  send();
  await answer({ option_id: 'b', version: 2, review: { likes: ['b'], dislikes: [] } });
  expect(await screen.findByRole('status')).toHaveTextContent('Saved');
  expect(screen.getByRole('img', { name: 'thumbs up' })).toHaveClass('done');
  expect(screen.queryByRole('button', { name: 'Send review' })).toBeNull();
  expect(onAnswered).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ likes: ['b'], dislikes: [], votes: { b: 'up' }, choice: 'Picked Second' }),
  );
});

it('uses the versioned job endpoint for a legacy deck correction', async () => {
  render(card({ useJobEndpoint: true }));
  vote('A');
  send();
  await answer(
    { option_id: 'a', expected_version: 2, review: { likes: ['a'], dislikes: [] } },
    '/jobs/j/commands/c/answer',
  );
});

it('names no option on the job endpoint when nothing was liked', async () => {
  const onAnswered = vi.fn();
  render(card({ useJobEndpoint: true, onAnswered }));
  note('Try something else');
  send();
  await answer(
    { expected_version: 2, review: { likes: [], dislikes: [], notes: 'Try something else', reReview: false } },
    '/jobs/j/commands/c/answer',
  );
  expect(onAnswered.mock.calls[0]![0].optionId).toBeUndefined();
});

it('keeps thumbs down distinct from needs changes on the legacy command API', async () => {
  const onAnswered = vi.fn();
  render(card({ onAnswered }));
  note('More contrast');
  const dialog = open('B', 'Second');
  fireEvent.click(within(dialog).getByRole('button', { name: 'B, thumbs down' }));
  fireEvent.change(within(dialog).getByLabelText('Note on B'), { target: { value: 'Too dark' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Send review' }));
  await answer({
    option_id: 'a',
    version: 2,
    review: { likes: [], dislikes: [{ option_id: 'b', reason: 'Too dark' }], notes: 'More contrast', reReview: false },
  });
  expect(onAnswered).toHaveBeenCalledWith(expect.objectContaining({ votes: { b: 'down' } }));
});

it('sends needs changes explicitly with its per-option note', async () => {
  const onAnswered = vi.fn();
  render(card({ onAnswered }));
  const dialog = open('B', 'Second');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Needs changes' }));
  fireEvent.change(within(dialog).getByLabelText('Note on B'), { target: { value: 'More contrast' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Send review' }));
  await answer({
    option_id: 'a',
    version: 2,
    change_request: true,
    review: { likes: [], dislikes: [{ option_id: 'b', reason: 'Needs changes: More contrast' }], reReview: false },
  });
  expect(onAnswered).toHaveBeenCalledWith(expect.objectContaining({ votes: { b: 'changes' } }));
});

it('announces the current negative verdict on a choice after closing its viewer', () => {
  render(card());
  for (const [control, verdict] of [
    ['B, thumbs down', 'thumbs down'],
    ['Needs changes', 'needs changes'],
  ]) {
    const dialog = open('B', 'Second');
    fireEvent.click(within(dialog).getByRole('button', { name: control }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    const choice = screen.getByRole('button', { name: 'B, thumbs up' });
    expect(choice).toHaveAttribute('aria-pressed', 'false');
    expect(choice).toHaveAccessibleDescription(`Current vote: ${verdict}`);
  }
});

it('selects only one thumbs-up for a text-only single-pick request', async () => {
  render(
    card({
      command: {
        ...command,
        text_only: true,
        options: [
          { id: 'a', label: 'First' },
          { id: 'b', label: 'Second' },
        ],
      },
    }),
  );
  vote('A');
  vote('B');
  expect(screen.getByRole('button', { name: 'A, thumbs up' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByRole('button', { name: 'B, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  send();
  await answer({ option_id: 'b', version: 2, review: { likes: ['b'], dislikes: [] } });
});

it.each(['one', 'many'] as const)('keeps a media shortlist and per-option notes for a %s-pick review', async (pick) => {
  render(card({ command: { ...command, pick } }));
  vote('A');
  const dialog = open('A', 'First');
  fireEvent.change(within(dialog).getByLabelText('Note on A'), { target: { value: 'Keep blue' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
  vote('B');
  send();
  await answer({
    option_id: 'a',
    version: 2,
    review: {
      likes: ['a', 'b'],
      dislikes: [],
      liked_notes: [{ option_id: 'a', reason: 'Keep blue' }],
      reReview: false,
    },
  });
});

it('keeps the draft locked while sending and deduplicates a double tap', async () => {
  let finish!: (value: unknown) => void;
  api.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(card());
  vote('A');
  const button = screen.getByRole('button', { name: 'Send review' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(screen.getByRole('button', { name: 'B, thumbs up' })).toBeDisabled();
  expect(screen.getByLabelText('Review note')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Ask for another round' })).toBeDisabled();
  // Only voting waits: a picture can always be looked at.
  expect(screen.getByRole('button', { name: 'Open B: Second' })).toBeEnabled();
  expect(api).toHaveBeenCalledTimes(1);
  finish({ status: 'answered' });
  await screen.findByRole('status');
});

it('offers every sound attached to an option', () => {
  const media = { url: '/first.mp3', width: 1, height: 1 };
  render(
    card({
      command: {
        ...command,
        options: [
          { ...command.options[0]!, audio: media, audioClips: [{ ...media, url: '/second.mp3' }] },
          command.options[1]!,
        ],
      },
    }),
  );
  expect(screen.getByLabelText('First audio')).toHaveAttribute('src', '/first.mp3');
  expect(screen.getByLabelText('First audio 2')).toHaveAttribute('src', '/second.mp3');
});

it('opens an image without voting, navigates next and back, and retains a vote', () => {
  render(card());
  const first = open('A', 'First');
  expect(within(first).getByRole('button', { name: 'A, thumbs up' })).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(within(first).getByRole('button', { name: 'Next' }));
  const second = screen.getByRole('dialog', { name: 'Second' });
  fireEvent.click(within(second).getByRole('button', { name: 'B, thumbs up' }));
  fireEvent.click(within(second).getByRole('button', { name: 'Previous' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'First' })).getByRole('button', { name: 'Close' }));
  expect(screen.getByRole('button', { name: 'B, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  expect(api).not.toHaveBeenCalled();
});

it('changes the option when a finger swipes the viewer sideways, and not for a mouse or a short drag', () => {
  render(card());
  const drag = (pointerType: string, from: number, to: number, y = 100) => {
    const media = screen.getByRole('dialog').querySelector('.vw-m')!;
    fireEvent.pointerDown(media, { pointerType, clientX: from, clientY: 100 });
    fireEvent.pointerUp(media, { pointerType, clientX: to, clientY: y });
  };
  open('A', 'First');
  drag('touch', 300, 100);
  expect(screen.getByRole('dialog', { name: 'Second' })).toBeInTheDocument();
  drag('touch', 100, 300);
  expect(screen.getByRole('dialog', { name: 'First' })).toBeInTheDocument();
  drag('mouse', 300, 100);
  drag('touch', 300, 270);
  drag('touch', 300, 200, 300);
  expect(screen.getByRole('dialog', { name: 'First' })).toBeInTheDocument();
});

it('uses the PC daemon route and keeps its ticket state', async () => {
  render(card({ command: { ...command, source: 'core', daemon: 'pc' } }));
  vote('A');
  send();
  await answer(
    { option_id: 'a', version: 2, review: { likes: ['a'], dislikes: [] } },
    '/core/commands/d/answer?daemon=pc',
  );
  await waitFor(() => expect(api).toHaveBeenCalledWith('/core/tickets/12/state?daemon=pc'));
});

it('keeps the chosen option and notes when a send fails and retries the same answer', async () => {
  api.mockRejectedValueOnce(new Error('offline'));
  render(card());
  note('Keep blue');
  vote('B');
  send();
  expect(await screen.findByRole('alert')).toHaveTextContent('That answer did not send');
  expect(screen.getByLabelText('Review note')).toHaveValue('Keep blue');
  expect(screen.getByRole('button', { name: 'B, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  send();
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  expect(api.mock.calls[0]).toEqual(api.mock.calls[1]);
});

it('explains when a ticket is held', async () => {
  api.mockRejectedValueOnce(new ApiError(409, { error: 'review_ticket_held' }));
  render(card());
  note('Keep blue');
  send();
  expect(await screen.findByRole('alert')).toHaveTextContent('This task is on hold');
  expect(screen.getByLabelText('Review note')).toHaveValue('Keep blue');
});

it('says who answered first, keeps the note readable, and lets the card leave', async () => {
  api.mockRejectedValueOnce(new ApiError(409, { status: 'answered', by: 'other', option_id: 'b' }));
  const onAnswered = vi.fn();
  render(card({ onAnswered }));
  vote('A');
  note('Keep blue');
  send();
  expect(await screen.findByRole('status')).toHaveTextContent('Already answered: Second. That answer counts');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Send review' })).toBeNull();
  expect(screen.getByText('Keep blue')).toBeInTheDocument();
  expect(onAnswered).toHaveBeenCalledOnce();
});

it('asks to look again when the question changed, keeping the draft', async () => {
  api.mockRejectedValueOnce(new ApiError(409, { status: 'open', by: 'other' }));
  render(card());
  vote('A');
  note('Keep blue');
  send();
  expect(await screen.findByRole('alert')).toHaveTextContent('This question changed');
  expect(screen.getByLabelText('Review note')).toHaveValue('Keep blue');
  expect(screen.getByRole('button', { name: 'Send review' })).toBeInTheDocument();
});

it('does not ask for an answer again when review recording is pending', async () => {
  api.mockRejectedValueOnce(new ApiError(503, { error: 'review_ledger_pending' }));
  render(card());
  note('Keep blue');
  send();
  expect(await screen.findByRole('alert')).toHaveTextContent('you do not need to send it again');
  expect(screen.queryByRole('button', { name: 'Send review' })).toBeNull();
});

const media = (name: string) => ({ url: `https://cdn.test/${name}.png`, width: 100, height: 100 });
const layoutCommand: CreatorCommand = {
  ...command,
  options: [
    { id: 'knight-2d', label: 'Knight sprite', media: media('k2'), layout: { row: 'Knight', stage: '2d' } },
    { id: 'knight-og', label: 'Knight pack', media: media('k0'), layout: { row: 'Knight', stage: 'original' } },
    { id: 'knight-3d', label: 'Knight model', media: media('k3'), layout: { row: 'Knight', stage: '3d' } },
    { id: 'tree-a', label: 'Tree A', media: media('ta'), layout: { row: 'Tree' } },
    { id: 'tree-og', label: 'Tree pack', media: media('t0'), layout: { row: 'Tree', stage: 'original' } },
  ],
};

it('lays out originals beside candidates, and never judges the original', async () => {
  render(card({ command: layoutCommand }));
  const knight = screen.getByRole('region', { name: 'Knight' });
  expect([...knight.querySelectorAll('img')].map((image) => image.alt)).toEqual([
    'Knight pack',
    'Knight model',
    'Knight sprite',
  ]);
  expect(within(knight).queryByRole('button', { name: 'A, thumbs up' })).toBeNull();
  vote('B');
  const dialog = open('C', 'Knight sprite');
  expect([...dialog.querySelectorAll('img')].map((image) => image.alt)).toEqual(['Knight pack', 'Knight sprite']);
  fireEvent.click(within(dialog).getByRole('button', { name: 'C, thumbs down' }));
  fireEvent.change(within(dialog).getByLabelText('Note on C'), { target: { value: 'Outline too thin' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Send review' }));
  await answer({
    option_id: 'knight-3d',
    version: 2,
    review: {
      likes: ['knight-3d'],
      dislikes: [{ option_id: 'knight-2d', reason: 'Outline too thin' }],
      reReview: false,
    },
  });
});

it('shows how each image was made and links ticket scenes', async () => {
  getEditorScenes.mockResolvedValueOnce({
    scenes: [
      { id: 'goblin-cave', rev: 5, author: 'kevin', updatedAt: '2026-11-23T00:00:00Z', agents: { '9': 1, '12': 4 } },
      { id: 'graveyard', rev: 2, author: 'agent:9', updatedAt: '2026-11-23T00:00:00Z', agents: { '9': 2 } },
    ],
  });
  const meta = { kind: 'image generation' as const, model: 'gpt-image-1', cost_usd: 0.04, ai_generated: true };
  render(card({ command: { ...command, options: [{ ...command.options[0]!, meta }, command.options[1]!] } }));
  expect(screen.getByText('image generation · gpt-image-1 · $0.04')).toBeVisible();
  expect(await screen.findByRole('link', { name: 'Edit Goblin cave' })).toHaveAttribute(
    'href',
    '/g/g?mode=edit&scene=goblin-cave&rev=4',
  );
  expect(screen.queryByRole('link', { name: 'Edit Graveyard' })).toBeNull();
});

it('closes enlarged media when the command version changes', () => {
  const view = render(card());
  const dialog = open('A', 'First');
  expect(within(dialog).getByLabelText('Note on A')).toHaveAttribute('maxLength', '1000');
  view.rerender(card({ command: { ...command, version: 3 } }));
  expect(screen.queryByRole('dialog', { name: 'First' })).toBeNull();
});

it('shows phases and advances with the card’s votes', async () => {
  render(card({ command: { ...command, phase: 'mock' } }));
  expect(screen.getByRole('list', { name: 'Phase' })).toHaveTextContent('MockPrototypeBuild');
  vote('A');
  fireEvent.click(screen.getByRole('button', { name: 'Approve → Prototype' }));
  await answer({ option_id: 'a', version: 2, review: { likes: ['a'], dislikes: [] }, advance: 'prototype' });
});

it.each([false, true])('does not advance with change notes, re-review %s', (checked) => {
  render(card({ command: { ...command, phase: 'mock' } }));
  note('Warmer light');
  if (checked) again();
  expect(screen.getByRole('button', { name: 'Approve → Prototype' })).toBeDisabled();
});

it('can advance with no votes and explains a pending phase advance', async () => {
  api.mockResolvedValueOnce({ status: 'answered', advanced: false });
  render(card({ command: { ...command, phase: 'polish' } }));
  expect(screen.getByRole('list', { name: 'Phase' })).toHaveTextContent('MockPrototypeBuildPolish');
  fireEvent.click(screen.getByRole('button', { name: 'Approve → Ship' }));
  await answer({ option_id: 'a', version: 2, review: { likes: [], dislikes: [] }, advance: 'ship' });
  expect(await screen.findByRole('alert')).toHaveTextContent('phase advance is pending');
});

it('collapses the same card, retaining the draft and showing how many requests wait', () => {
  const onToggleCollapsed = vi.fn();
  const props = { onToggleCollapsed, pendingCount: 3 };
  const view = render(card(props));
  vote('A');
  note('Keep this');
  fireEvent.click(screen.getByRole('button', { name: 'Collapse review' }));
  expect(onToggleCollapsed).toHaveBeenCalledOnce();
  view.rerender(card({ ...props, collapsed: true }));
  expect(screen.getByRole('button', { name: 'Open review' })).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByRole('img', { name: '3 requests' })).toBeVisible();
  expect(document.querySelector('.rv-body')).toHaveAttribute('inert');
  view.rerender(card({ ...props, collapsed: false }));
  expect(screen.getByRole('button', { name: 'A, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByLabelText('Review note')).toHaveValue('Keep this');
});

it('uses the shared library card and accessible controls', () => {
  render(card());
  expect(screen.getByRole('article', { name: 'Which?' })).toHaveAttribute('data-review-card');
  expect(screen.getByRole('button', { name: 'A, thumbs up' })).toHaveClass('k');
  expect(rawControls(document.body, ['.rv .choice', '.rv .k', '.rv .orb', '.rv .input'])).toEqual([]);
});
