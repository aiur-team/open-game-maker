import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

// WorkflowProgress.dc.html, approved 2026-12-23: on a task's own page the button stands under the request.
it('puts the button under the open rows when asked', () => {
  render(
    <GlassTaskSection label="Requests" past={{ label: 'Past Requests', count: 1, rows: [row('Done')], below: true }}>
      <GlassTaskRows rows={[row('Open')]} />
    </GlassTaskSection>,
  );
  const past = screen.getByRole('button', { name: 'Past Requests 1' });
  expect(screen.getByText('Open').compareDocumentPosition(past)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  fireEvent.click(past);
  expect(past.compareDocumentPosition(screen.getByText('Done'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

it('has no button when nothing is finished', () => {
  render(<GlassTaskSection label="Requests" count={0} past={{ label: 'Past Requests', count: 0, rows: [] }} />);
  expect(screen.queryByRole('button')).toBeNull();
});

// AppTaskScopes.dc.html, which Kevin called correct on 2026-12-23: one list for every game, named by game inside.
it('names a group above its first row, also when that row is open', () => {
  const rows = [{ ...row('A'), group: 'Helm' }, { ...row('B', true), group: 'Cellar' }, row('C')];
  const { container } = render(<GlassTaskRows attention rows={rows} />);
  expect([...container.children].map((part) => [part.className, part.textContent])).toEqual([
    ['task-rows attention', 'HelmA'],
    ['cap', 'Cellar'],
    ['', 'B'],
    ['task-rows attention', 'C'],
  ]);
  expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual([
    'Helm',
    'Cellar',
  ]);
});

it('stands an opened request on its own between the lists that wait', () => {
  const { container } = render(<GlassTaskRows attention rows={[row('A'), row('B'), row('C', true), row('D')]} />);
  expect([...container.children].map((part) => [part.className, part.textContent])).toEqual([
    ['task-rows attention', 'AB'],
    ['', 'C'],
    ['task-rows attention', 'D'],
  ]);
});

// A request can arrive while the creator holds a row or its focus: the rows already there must not be made again.
it('keeps the rows it shows when another arrives above them or opens', () => {
  const field = (key: string, open = false) => ({ key, open, node: <input aria-label={key} /> });
  const { rerender } = render(<GlassTaskRows attention rows={[field('A'), field('B'), field('C')]} />);
  const [b, c] = [screen.getByLabelText('B'), screen.getByLabelText('C')];
  b.focus();
  rerender(<GlassTaskRows attention rows={[field('New'), field('A'), field('B'), field('C')]} />);
  expect(screen.getByLabelText('B')).toBe(b);
  expect(b).toHaveFocus();
  rerender(<GlassTaskRows attention rows={[field('B'), field('C')]} />);
  expect([screen.getByLabelText('B'), screen.getByLabelText('C')]).toEqual([b, c]);
  expect(b).toHaveFocus();
});

// The Tasks screen's own cards share this component and do not take the request row's look.
it('leaves a task card without options as it was', () => {
  render(<GlassTaskCard kind="Image" question="Which bend?" age="5m" openLabel="Open task" onOpen={() => {}} />);
  const open = screen.getByRole('button', { name: 'Open task' });
  expect(open.closest('article')!.className).toBe('task-card');
  expect(open).not.toHaveAttribute('aria-expanded');
  expect(within(open).getByText('5m')).toHaveClass('task-age');
  expect(open.querySelector('.request-options, .pill')).toBeNull();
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
  expect([...open.querySelectorAll('.request-options > span')].map((letter) => letter.textContent)).toEqual(['A', 'B']);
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

it('shows a thumb on an answered picture only when one was given', () => {
  const answered = (verdict?: 'up') => (
    <GlassReviewChoice single answered letter="A" label="Door" verdict={verdict} onOpen={() => {}} onPick={() => {}}>
      <span>Door</span>
    </GlassReviewChoice>
  );
  const { container, rerender } = render(answered('up'));
  expect(screen.getByRole('img', { name: 'A, thumbs up' })).toBeVisible();
  rerender(answered());
  expect(container.querySelector('.k')).toBeNull();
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

// A task that opens with a request waiting must not show the message bar under it first and then fold it away.
it('puts a request that arrives in the message bar’s place at once, and lets its arrow move the two', () => {
  const finish = vi.fn();
  const dock = (active: boolean, open: boolean) => (
    <GlassReviewDock active={active} open={open} dockRef={() => {}}>
      <textarea aria-label="Message" />
    </GlassReviewDock>
  );
  const { container, rerender } = render(dock(false, false));
  // jsdom has no animations, so the bar gets one that never ends by itself.
  Object.assign(container.querySelector('.cfold')!, { getAnimations: () => [{ finish }] });
  rerender(dock(true, true));
  expect(finish).toHaveBeenCalledOnce();
  rerender(dock(true, false));
  rerender(dock(true, true));
  expect(finish).toHaveBeenCalledOnce();
});

it('hides the bar on the other tab, even while a request is open in it', () => {
  const style = document.createElement('style');
  style.textContent = readFileSync(resolve(import.meta.dirname, 'glass-review-thread.css'), 'utf8');
  document.head.append(style);
  const dock = (hidden: boolean) => (
    <GlassReviewDock active open hidden={hidden} dockRef={() => {}}>
      <textarea aria-label="Message" />
    </GlassReviewDock>
  );
  const { container, rerender } = render(dock(false));
  const display = () => getComputedStyle(container.querySelector('.fixbar')!).display;
  expect(display()).toBe('flex');
  rerender(dock(true));
  expect(display()).toBe('none');
  style.remove();
});

it('leads from a reply to what it answers, only where the chat holds it', () => {
  const onSource = vi.fn();
  const reply = (source?: () => void) => (
    <GlassReplyMessage quote={{ key: 'm1', text: 'The doors sit now.' }} onSource={source}>
      <p>Make them wider</p>
    </GlassReplyMessage>
  );
  const { rerender } = render(reply(onSource));
  const source = screen.getByRole('button', { name: 'Show what this answers' });
  expect(source).toHaveAccessibleDescription('The doors sit now.');
  fireEvent.click(source);
  expect(onSource).toHaveBeenCalledOnce();
  rerender(reply());
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText('The doors sit now.')).toBeVisible();
});

// Kevin 2026-12-22: one progress bar with its percent beside it, "always", and "N/A if an error occurred".
it('shows one bar with its percent, N/A when that is not known, and neither while it loads', () => {
  const card = (percent?: number | null) => (
    <GlassTaskContext status={{ tone: 'work', label: 'Working' }} facts={['Running 35 min']} percent={percent} />
  );
  const { rerender } = render(card(54.6));
  expect(screen.getAllByRole('progressbar', { name: 'Task progress' })).toHaveLength(1);
  expect(screen.getByText('55%')).toBeVisible();
  rerender(card(null));
  expect(screen.getByRole('progressbar', { name: 'Task progress' })).toHaveAttribute('aria-valuetext', 'N/A');
  expect(screen.getByText('N/A')).toBeVisible();
  rerender(card());
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByText(/%$|N\/A/u)).toBeNull();
});

// Loading the app again would lose the chat behind the game, so only a page the server answers is a plain link.
it('plays a page of the app without loading the app again', () => {
  const onPlay = vi.fn();
  render(
    <MemoryRouter initialEntries={['/review']}>
      <Routes>
        <Route path="/review" element={<GlassReviewPlay to="/g/blobs?build=1" onPlay={onPlay} />} />
        <Route path="/g/blobs" element={<p>Blobs</p>} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('link', { name: 'Play' }));
  expect(onPlay).toHaveBeenCalledOnce();
  expect(screen.getByText('Blobs')).toBeVisible();
  cleanup();
  render(<GlassReviewPlay href="/live/blobs/42?generation=2" />);
  expect(screen.getByRole('link', { name: 'Play' })).toHaveAttribute('href', '/live/blobs/42?generation=2');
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

// On a phone the opened request covers the list, so Tab must not reach what lies behind it.
it('keeps Tab in an opened request whose last controls are folded away', () => {
  vi.stubGlobal('innerWidth', 390);
  render(
    <GlassReviewDetail title="Which torch fits?" onClose={() => {}}>
      <button>Close</button>
      <button>Send review</button>
      <div inert>
        <button>Record</button>
      </div>
    </GlassReviewDetail>,
  );
  screen.getByRole('button', { name: 'Send review' }).focus();
  fireEvent.keyDown(screen.getByRole('button', { name: 'Send review' }), { key: 'Tab' });
  expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
});
