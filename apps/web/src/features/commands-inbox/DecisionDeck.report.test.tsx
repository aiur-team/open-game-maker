import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { CreatorCommand } from '@ogm/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import { DecisionDeck } from './DecisionDeck';

const answer = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./commands', () => ({ answerCommand: answer }));
vi.mock('./ReviewDeck', () => ({ isReviewDeck: () => false, ReviewDeck: () => null }));
afterEach(cleanup);

it('keeps the last report confirmation open after the inbox removes it', async () => {
  const command: CreatorCommand = {
    game_id: 'g1',
    game_title: 'Cellar',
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
      { id: 'needs_info', label: 'Needs info' },
    ],
    report: {
      reporter: { role: 'player' },
      created_at: '2026-12-14T12:00:00.000Z',
      text: 'Stuck',
      build_label: 'Build unknown',
      diagnostics: [],
    },
  };
  const close = vi.fn();
  const view = render(<DecisionDeck commands={[command]} first={command} onClose={close} />);
  fireEvent.click(screen.getByRole('button', { name: 'Needs info' }));
  expect(await screen.findByText('Needs info sent')).toBeVisible();
  view.rerender(<DecisionDeck commands={[]} first={command} onClose={close} />);
  expect(screen.getByText('Needs info sent')).toBeVisible();
  expect(close).not.toHaveBeenCalled();
});

it('walks past unanswered reports in inbox order', () => {
  answer.mockClear();
  const commands: CreatorCommand[] = [1, 2, 3].map((number) => ({
    game_id: 'g1',
    game_title: 'Cellar',
    job_id: null,
    ticket: null,
    title: 'Bug report',
    command_id: `report:r${number}`,
    decision_id: `report:r${number}`,
    version: 1,
    question: `Report ${number}`,
    blocking: false,
    opened_at: '2026-12-14T12:00:00.000Z',
    options: [{ id: 'approve', label: 'Approve' }],
    report: {
      reporter: { role: 'player' },
      created_at: '2026-12-14T12:00:00.000Z',
      text: `Report ${number}`,
      build_label: 'Build unknown',
      diagnostics: [],
    },
  }));
  render(<DecisionDeck commands={commands} first={commands[0]!} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Next decision' }));
  expect(screen.getByText(/Report 2/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Next decision' }));
  expect(screen.getByText(/Report 3/)).toBeVisible();
  expect(answer).not.toHaveBeenCalled();
});
