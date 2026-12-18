import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { GameCommand } from '@ogm/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ReportReview } from './ReportReview';
import { ApiError } from '../../lib/api/client';

const answer = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./commands', () => ({
  answerCommand: answer,
  creatorCommandsQueryKey: ['creator-commands'],
  gameCommandsQueryKey: (id: string) => ['game-commands', id],
}));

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
afterEach(cleanup);

describe('bug report review', () => {
  it('shows the player’s words and screenshot with diagnostics folded and copyable', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<ReportReview gameId="g1" command={command} onClose={vi.fn()} onAnswered={vi.fn()} />);
    expect(screen.getByText(/The door is stuck/)).toHaveTextContent('It happened twice.');
    expect(screen.getByText(/Maya/)).toBeVisible();
    expect(screen.getByText('Older build')).toBeVisible();
    expect(screen.getByText('iPhone, Safari')).toBeVisible();
    expect(screen.getByRole('img', { name: 'Player screenshot' })).toHaveAttribute(
      'src',
      command.report!.screenshot!.url,
    );
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    fireEvent.click(screen.getByRole('button', { name: 'Open full screenshot' }));
    expect(open).toHaveBeenCalledWith(command.report!.screenshot!.url, '_blank', 'noopener,noreferrer');
    open.mockRestore();
    expect(screen.queryByText('390x844')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Diagnostics' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy diagnostics' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('screen: 390x844\nbridge: ready'));
    expect(await screen.findByText('Copied')).toBeVisible();
  });

  // Kevin 12-18: the owner approves or archives; there is no Decline and no asking the player for more info (#3386).
  it('offers only Approve and Archive, and Archive starts no fix', async () => {
    const onAnswered = vi.fn();
    render(<ReportReview gameId="g1" command={command} onClose={vi.fn()} onAnswered={onAnswered} />);
    const actions = screen.getByText('Approve').closest('[data-decision-pending]') as HTMLElement;
    expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Approve', 'Archive']);
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('Archived')).toBeVisible();
    expect(screen.getByText('No fix will start.')).toBeVisible();
    expect(answer).toHaveBeenCalledWith('g1', expect.objectContaining({ decision_id: 'report:r1' }), 'archive');
    expect(onAnswered).toHaveBeenCalledWith('archive');
  });

  it('handles a text-only long report and reports that the request was sent', async () => {
    const onAnswered = vi.fn();
    const text = 'The goblin got stuck. '.repeat(80);
    const report = { ...command.report!, text, screenshot: undefined };
    render(<ReportReview gameId="g1" command={{ ...command, report }} onClose={vi.fn()} onAnswered={onAnswered} />);
    expect(screen.getByRole('button', { name: 'Archive' }).closest('[data-decision-pending]')).not.toBeNull();
    expect(screen.getByText(new RegExp(text.trim()))).toBeVisible();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('Archived')).toBeVisible();
    // The answered state heads with plain text, not a status pill (Kevin 12-17: copy the boards exactly).
    expect(screen.getByRole('heading', { name: 'Archived' })).not.toHaveClass('ogm-status-done');
    expect(answer).toHaveBeenCalledWith('g1', expect.objectContaining({ decision_id: 'report:r1' }), 'archive');
    expect(onAnswered).toHaveBeenCalledWith('archive');
  });

  it('leaves the actions available after a failed answer', async () => {
    answer.mockRejectedValueOnce(new Error('offline'));
    render(<ReportReview gameId="g1" command={command} onClose={vi.fn()} onAnswered={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again');
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('shows an already-answered state after a conflict without claiming which verdict won', async () => {
    answer.mockRejectedValueOnce(new ApiError(409, { error: 'conflict' }));
    const onAnswered = vi.fn();
    render(<ReportReview gameId="g1" command={command} onClose={vi.fn()} onAnswered={onAnswered} />);
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('Already answered')).toBeVisible();
    expect(screen.queryByText('Archived')).toBeNull();
    expect(onAnswered).toHaveBeenCalledWith('already_answered');
  });
});
