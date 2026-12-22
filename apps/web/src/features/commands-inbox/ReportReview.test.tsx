import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { GameCommand } from '@ogm/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ReportReview } from './ReportReview';
import { ApiError } from '../../lib/api/client';
import { queryClient } from '../../app/query';

const answer = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./commands', () => ({
  answerCommand: answer,
  creatorCommandsQueryKey: ['creator-commands'],
  gameCommandsQueryKey: (id: string) => ['game-commands', id],
}));
const game = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'g1', title: 'Goblin Cellar', logoUrl: 'https://example.test/logo.webp' })),
);
vi.mock('../editor/api', () => ({ getGame: game }));

const command: GameCommand = {
  job_id: null,
  ticket: null,
  title: 'Bug report',
  command_id: 'report:r1',
  decision_id: 'report:r1',
  version: 1,
  question: 'Bug report',
  blocking: false,
  opened_at: '2026-12-14T12:00:00.000Z',
  options: [
    { id: 'approve', label: 'Approve' },
    { id: 'archive', label: 'Archive' },
  ],
  report: {
    reporter: { role: 'player', name: 'Maya' },
    created_at: '2026-12-14T12:00:00.000Z',
    text: 'The door is stuck.\n\nIt happened twice.',
    build_label: 'Older build',
    mode: 'play',
    device: 'iPhone, Safari',
    screenshot: { url: 'https://example.test/screenshot.webp', width: 390, height: 844 },
    diagnostics: [
      { key: 'screen', value: '390x844' },
      { key: 'bridge', value: 'ready' },
    ],
  },
};

beforeEach(() => answer.mockReset().mockResolvedValue(undefined));
afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe('bug report review', () => {
  it('shows the player’s words and screenshot with the logs folded and copyable', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<ReportReview gameId="g1" command={command} onClose={vi.fn()} onAnswered={vi.fn()} />);
    expect(screen.getByText(/The door is stuck/)).toHaveTextContent('It happened twice.');
    expect(screen.getByText(/Maya/)).toBeVisible();
    // Kevin 12-18: the date stands apart, at the top right.
    expect(screen.getByText(/Maya/)).not.toHaveTextContent('2026');
    expect(screen.getByText(/2026/).tagName).toBe('TIME');
    // Labels are plain text beside the reporter, never buttons (Kevin 12-18 round 6).
    expect(screen.getByText(/Older build · iPhone, Safari/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Older build|iPhone/ })).toBeNull();
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    fireEvent.click(screen.getByRole('button', { name: 'Open screenshot from now' }));
    expect(open).toHaveBeenCalledWith(command.report!.screenshot!.url, '_blank', 'noopener,noreferrer');
    open.mockRestore();
    expect(screen.queryByText('390x844')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Logs' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy logs' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('screen: 390x844\nbridge: ready'));
    expect(await screen.findByText('Copied')).toBeVisible();
  });

  // Kevin 12-18: the owner approves or archives; there is no Decline and no asking the player for more info (#3386).
  it('offers only Approve and Archive, and Archive starts no fix', async () => {
    const onAnswered = vi.fn();
    render(<ReportReview gameId="g1" command={command} onClose={vi.fn()} onAnswered={onAnswered} />);
    const actions = screen
      .getByRole('button', { name: 'Approve, start a fix' })
      .closest('[data-decision-pending]') as HTMLElement;
    expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Archive, no fix', 'Approve, start a fix']);
    fireEvent.click(screen.getByRole('button', { name: 'Archive, no fix' }));
    expect(await screen.findByText('Archived')).toBeVisible();
    expect(screen.getByText('No fix will start.')).toBeVisible();
    expect(answer).toHaveBeenCalledWith(
      'g1',
      expect.objectContaining({ decision_id: 'report:r1' }),
      'archive',
      undefined,
      undefined,
      expect.any(Function),
    );
    expect(onAnswered).toHaveBeenCalledWith('archive');
  });

  it('handles a text-only long report and reports the answer', async () => {
    const onAnswered = vi.fn();
    const text = 'The goblin got stuck. '.repeat(80);
    const report = { ...command.report!, text, screenshot: undefined };
    render(<ReportReview gameId="g1" command={{ ...command, report }} onClose={vi.fn()} onAnswered={onAnswered} />);
    expect(screen.getByRole('button', { name: 'Archive, no fix' }).closest('[data-decision-pending]')).not.toBeNull();
    expect(screen.getByText(new RegExp(text.trim()))).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Open screenshot/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Archive, no fix' }));
    expect(await screen.findByText('Archived')).toBeVisible();
    // Only Approved is the green pill (Kevin 12-18 round 6); Archived stays neutral.
    expect(screen.getByText('Archived')).not.toHaveClass('ogm-status-done');
    expect(answer).toHaveBeenCalledWith(
      'g1',
      expect.objectContaining({ decision_id: 'report:r1' }),
      'archive',
      undefined,
      undefined,
      expect.any(Function),
    );
    expect(onAnswered).toHaveBeenCalledWith('archive');
  });

  it('leaves the actions available after a failed answer', async () => {
    answer.mockRejectedValueOnce(new Error('offline'));
    render(<ReportReview gameId="g1" command={command} onClose={vi.fn()} onAnswered={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve, start a fix' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again');
    expect(screen.getByRole('button', { name: 'Approve, start a fix' })).toBeEnabled();
  });

  it('shows an already-answered state after a conflict without claiming which verdict won', async () => {
    answer.mockRejectedValueOnce(new ApiError(409, { error: 'conflict' }));
    const onAnswered = vi.fn();
    render(<ReportReview gameId="g1" command={command} onClose={vi.fn()} onAnswered={onAnswered} />);
    fireEvent.click(screen.getByRole('button', { name: 'Archive, no fix' }));
    expect(await screen.findByText('Already answered')).toBeVisible();
    expect(screen.queryByText('Archived')).toBeNull();
    expect(onAnswered).toHaveBeenCalledWith('already_answered');
  });
});

describe('bug report card', () => {
  // Kevin 12-18 (ReportReviewCard): a card under the game's logo, four recent screenshots, and one group of
  // icon-only buttons with no words beside them.
  it('shows the game logo, up to four labelled screenshots and icon-only grouped actions', async () => {
    const shots = ['now', '−5 s', '−10 s', '−15 s', '−20 s'].map((label, index) => ({
      url: `https://example.test/still-${index}.webp`,
      width: 390,
      height: 844,
      kind: 'image' as const,
      label,
    }));
    render(
      <ReportReview
        gameId="g1"
        command={{ ...command, report: { ...command.report!, screenshots: shots } }}
        onClose={vi.fn()}
        onAnswered={vi.fn()}
        onNext={vi.fn()}
      />,
    );
    expect(await screen.findByRole('img', { name: 'Goblin Cellar' })).toHaveAttribute(
      'src',
      'https://example.test/logo.webp',
    );
    const card = screen.getByRole('region', { name: 'Bug report' });
    expect(
      within(card)
        .getAllByRole('button', { name: /^Open screenshot from/ })
        .map((button) => button.textContent),
    ).toEqual(['now', '−5 s', '−10 s', '−15 s']);
    const actions = within(card).getByRole('button', { name: 'Next decision' }).parentElement!;
    expect(within(actions).getAllByRole('button')).toHaveLength(3);
    expect(actions.textContent).toBe('');
  });
});
