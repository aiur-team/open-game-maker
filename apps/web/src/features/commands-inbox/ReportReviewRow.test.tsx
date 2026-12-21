import { render, screen } from '@testing-library/react';
import type { GameCommand } from '@ogm/contracts';
import { MemoryRouter } from 'react-router';
import { expect, it } from 'vitest';
import { ReviewRowLink } from './ReviewRows';

it('distinguishes text-only reports by their own descriptions', () => {
  const command: GameCommand = {
    job_id: null,
    ticket: null,
    title: 'Bug report',
    command_id: 'report:r1',
    decision_id: 'report:r1',
    version: 1,
    question: 'The door is stuck',
    blocking: false,
    opened_at: '2026-12-14T12:00:00.000Z',
    options: [
      { id: 'approve', label: 'Approve' },
      { id: 'archive', label: 'Archive' },
    ],
    report: {
      reporter: { role: 'player' },
      created_at: '2026-12-14T12:00:00.000Z',
      text: 'The door is stuck',
      build_label: 'Build unknown',
      diagnostics: [],
    },
  };
  render(
    <MemoryRouter>
      <ReviewRowLink command={command} href="/review/1" />
      <ReviewRowLink
        command={{ ...command, command_id: 'report:r2', report: { ...command.report!, text: 'The bridge vanished' } }}
        href="/review/2"
      />
    </MemoryRouter>,
  );
  expect(screen.getByRole('link', { name: /Bug report · The door is stuck/ })).toBeVisible();
  expect(screen.getByRole('link', { name: /Bug report · The bridge vanished/ })).toBeVisible();
});
