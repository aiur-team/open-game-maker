import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { GameCommand } from '@ogm/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ReportReview } from './ReportReview';
import { reportPlayUrl } from './ReportLinks';
import { queryClient } from '../../app/query';

const answer = vi.hoisted(() => vi.fn());
vi.mock('./commands', () => ({
  answerCommand: answer,
  creatorCommandsQueryKey: ['creator-commands'],
  gameCommandsQueryKey: (id: string) => ['game-commands', id],
}));
vi.mock('../editor/api', () => ({ getGame: vi.fn(async () => ({ id: 'g1', title: 'Goblin Cellar' })) }));
const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));
const openConversation = vi.hoisted(() => vi.fn());
vi.mock('../build-chat/conversation', () => ({ openConversation }));

const origin = 'https://app.example.test';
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
    reporter: { role: 'player' },
    created_at: '2026-12-14T12:00:00.000Z',
    text: 'The goblin walked through the wall.',
    build_label: 'Latest build',
    device: 'iPhone, Safari',
    diagnostics: [{ key: 'screen', value: '390x844' }],
  },
};
const job = (state: string, aiurIssueNumber: number | null) => ({ id: 'j1', gameId: 'g1', state, aiurIssueNumber });

beforeEach(() => {
  // Approve answers with the repair job it started.
  answer.mockReset().mockImplementation(async (...args: unknown[]) => {
    (args[5] as (response: { job_id?: string }) => void)({ job_id: 'j1' });
    return 'sent';
  });
  api.mockReset();
  openConversation.mockReset();
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe('Play', () => {
  // The Snapshot line is text from the player's client: only this app's link to this game may be followed.
  it('plays the reported moment only from this app and this game, otherwise the game', () => {
    const at = (value: string) => reportPlayUrl('g1', [{ key: 'Snapshot', value }], origin);
    expect(at(`${origin}/g/g1?build=b1&snapshot=s1`)).toBe('/g/g1?build=b1&snapshot=s1');
    expect(at(`https://evil.example.test/g/g1?snapshot=s1`)).toBe('/g/g1?mode=play');
    expect(at(`${origin}/g/g2?snapshot=s1`)).toBe('/g/g1?mode=play');
    expect(at(`${origin}/g/g10?snapshot=s1`)).toBe('/g/g1?mode=play');
    expect(at('not a link')).toBe('/g/g1?mode=play');
    expect(reportPlayUrl('g1', [], origin)).toBe('/g/g1?mode=play');
  });

  it('shows Play and Logs as buttons, and no Logs when the report has none', () => {
    const { rerender } = render(<ReportReview gameId="g1" command={command} onClose={vi.fn()} onAnswered={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Play the reported moment' })).toHaveTextContent('Play');
    expect(screen.getByRole('button', { name: 'Logs' })).toHaveAttribute('aria-expanded', 'false');
    rerender(
      <ReportReview
        gameId="g1"
        command={{ ...command, report: { ...command.report!, diagnostics: [] } }}
        onClose={vi.fn()}
        onAnswered={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Logs' })).toBeNull();
  });
});

describe('answered card', () => {
  // Kevin 12-18 round 6: Approved is a green pill; the filed task and a working agent's chat are one tap away.
  it('links the approved fix to its task and, while the agent works, its chat', async () => {
    api.mockResolvedValue(job('running', 212));
    render(<ReportReview gameId="g1" command={command} onClose={vi.fn()} onAnswered={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve, start a fix' }));
    expect(await screen.findByText('Approved')).toHaveClass('ogm-status-done');
    expect(api).toHaveBeenCalledWith('/jobs/j1');
    expect(await screen.findByRole('button', { name: 'Open task #212' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Open the agent chat' }));
    expect(openConversation).toHaveBeenCalledWith('j1');
  });

  it('offers no chat once the job ends, and no task before one is filed', async () => {
    api.mockResolvedValue(job('done', null));
    render(<ReportReview gameId="g1" command={command} onClose={vi.fn()} onAnswered={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve, start a fix' }));
    expect(await screen.findByText('Approved')).toBeVisible();
    await vi.waitFor(() => expect(api).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /^Open task/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open the agent chat' })).toBeNull();
  });

  it('asks for no job after Archive', async () => {
    render(<ReportReview gameId="g1" command={command} onClose={vi.fn()} onAnswered={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Archive, no fix' }));
    expect(await screen.findByText('Archived')).not.toHaveClass('ogm-status-done');
    expect(api).not.toHaveBeenCalled();
  });
});
