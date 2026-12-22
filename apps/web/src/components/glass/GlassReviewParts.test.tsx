import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
  GlassReplyMessage,
  GlassReviewChoice,
  GlassReviewDetail,
  GlassReviewDock,
  GlassReviewOutcome,
  GlassReviewPlay,
  GlassTaskCard,
  GlassTaskContext,
  GlassTaskRows,
  GlassTaskSection,
} from '.';

afterEach(cleanup);

const row = (key: string, open = false) => ({ key, open, node: <p>{key}</p> });

// Kevin 2026-12-22: only what is active is open, so there is room for it on screen.
it('keeps finished rows behind a button and opens them in line, under the open ones', () => {
  render(
    <GlassTaskSection label="Requests" count={1} past={{ label: 'Past Requests', count: 2, rows: [row('Done')] }}>
      <GlassTaskRows rows={[row('Open')]} />
    </GlassTaskSection>,
  );
  const past = screen.getByRole('button', { name: 'Past Requests 2' });
  expect(past).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('Done')).toBeNull();
  fireEvent.click(past);
  expect(within(screen.getByRole('group', { name: 'Past Requests' })).getByText('Done')).toBeVisible();
  expect(screen.getByText('Open').compareDocumentPosition(screen.getByText('Done'))).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
  fireEvent.click(past);
  expect(screen.queryByText('Done')).toBeNull();
});

it('has no button when nothing is finished', () => {
  render(<GlassTaskSection label="Requests" count={0} past={{ label: 'Past Requests', count: 0, rows: [] }} />);
  expect(screen.queryByRole('button')).toBeNull();
});

it('stands an opened request on its own between the lists that wait', () => {
  const { container } = render(<GlassTaskRows attention rows={[row('A'), row('B'), row('C', true), row('D')]} />);
  expect([...container.children].map((part) => [part.className, part.textContent])).toEqual([
    ['task-rows attention', 'AB'],
    ['', 'C'],
    ['task-rows attention', 'D'],
  ]);
});

it('names a request row and its options, and says it opens', () => {
  render(
    <GlassTaskCard
      kind="Image"
      question="Which torch fits?"
      optionCount={2}
      requestBadge="Round 1"
      openLabel="Open request: Which torch fits?"
      onOpen={() => {}}
    />,
  );
  const open = screen.getByRole('button', { name: 'Open request: Which torch fits?' });
  expect(open).toHaveAttribute('aria-expanded', 'false');
  expect(within(open).getByText('Round 1')).toBeVisible();
  expect(within(open).getByText('B')).toBeVisible();
});

// The picture opens large and the letter votes, so neither can be pressed for the other.
it('opens an option with its picture and votes with its letter', () => {
  const onOpen = vi.fn();
  const onPick = vi.fn();
  const choice = (verdict?: 'up' | 'down') => (
    <GlassReviewChoice letter="A" label="Wide bend" verdict={verdict} onOpen={onOpen} onPick={onPick}>
      <span>Wide bend</span>
    </GlassReviewChoice>
  );
  const { rerender } = render(choice());
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Wide bend' }));
  expect([onOpen.mock.calls.length, onPick.mock.calls.length]).toEqual([1, 0]);
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  expect([onOpen.mock.calls.length, onPick.mock.calls.length]).toEqual([1, 1]);
  rerender(choice('up'));
  expect(screen.getByRole('button', { name: 'A, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  // A thumbs down is another verdict, not a thumbs up that is off.
  rerender(choice('down'));
  const vote = screen.getByRole('button', { name: 'A, thumbs up' });
  expect(vote).toHaveAttribute('aria-pressed', 'false');
  expect(vote).toHaveAccessibleDescription('Current vote: thumbs down');
});

it('says a thumb without words, and the other verdicts with them', () => {
  render(
    <>
      <GlassReviewOutcome verdict="up" />
      <GlassReviewOutcome verdict="down" />
      <GlassReviewOutcome verdict="changes" />
      <GlassReviewOutcome />
    </>,
  );
  expect(screen.getByRole('img', { name: 'thumbs up' })).toHaveTextContent('');
  expect(screen.getByRole('img', { name: 'thumbs down' })).toHaveTextContent('');
  expect(screen.getByText('Needs changes')).toBeVisible();
  expect(screen.getByText('Note')).toBeVisible();
});

it('keeps the message bar out of reach while a request is open over it', () => {
  const dock = (open: boolean) => (
    <GlassReviewDock active open={open} dockRef={() => {}}>
      <textarea aria-label="Message" />
    </GlassReviewDock>
  );
  const { rerender } = render(dock(true));
  expect(screen.getByLabelText('Message').closest('[inert]')).not.toBeNull();
  rerender(dock(false));
  expect(screen.getByLabelText('Message').closest('[inert]')).toBeNull();
});

it('leads from a reply to what it answers, only where the chat holds it', () => {
  const onSource = vi.fn();
  const reply = (source?: () => void) => (
    <GlassReplyMessage quote={{ key: 'm1', text: 'The doors sit now.' }} onSource={source}>
      <p>Make them wider</p>
    </GlassReplyMessage>
  );
  const { rerender } = render(reply(onSource));
  fireEvent.click(screen.getByRole('button', { name: 'Show what this answers' }));
  expect(onSource).toHaveBeenCalledOnce();
  rerender(reply());
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText('The doors sit now.')).toBeVisible();
});

// Kevin 2026-12-22: one progress bar, with its percent beside it.
it('shows one bar with its percent, and none while the progress is unknown', () => {
  const card = (percent?: number) => (
    <GlassTaskContext status={{ tone: 'work', label: 'Working' }} facts={['Running 35 min']} percent={percent} />
  );
  const { rerender } = render(card(54.6));
  expect(screen.getAllByRole('progressbar', { name: 'Task progress' })).toHaveLength(1);
  expect(screen.getByText('55%')).toBeVisible();
  rerender(card());
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByText(/%$/u)).toBeNull();
});

it('plays a build of another site in a tab of its own that cannot reach this one', () => {
  const { rerender } = render(<GlassReviewPlay url="https://games.example/live/1" />);
  const link = screen.getByRole('link', { name: 'Play' });
  expect([link.getAttribute('target'), link.getAttribute('rel')]).toEqual(['_blank', 'noopener noreferrer']);
  rerender(<GlassReviewPlay url="/g/blobs" />);
  expect(screen.getByRole('link', { name: 'Play' })).not.toHaveAttribute('target');
});

it('closes an opened request on Escape without closing the list behind it', () => {
  const onClose = vi.fn();
  const closeList = vi.fn();
  render(
    <div onKeyDown={closeList}>
      <GlassReviewDetail title="Which torch fits?" onClose={onClose}>
        <p>Two torches</p>
      </GlassReviewDetail>
    </div>,
  );
  const detail = screen.getByRole('dialog', { name: 'Which torch fits?' });
  expect(detail).toHaveFocus();
  fireEvent.keyDown(detail, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledOnce();
  expect(closeList).not.toHaveBeenCalled();
});
