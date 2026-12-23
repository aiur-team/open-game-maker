import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { StreamedChatMessage } from '../stream';
import { CommandRow } from './CommandRow';

const command = {
  decision_id: 'dec_0000000000000001',
  question: 'Which door?',
  options: [
    { id: 'oak', label: 'Oak' },
    { id: 'iron', label: 'Iron' },
  ],
  status: 'open' as const,
};
const message = {
  ...{ id: 'm_1', job_id: 'j_1', at: '2026-11-01T09:00:00Z', actor: 'agent', kind: 'command' },
  command,
} as StreamedChatMessage;
const failure = 'Your answer could not be sent. Try again.';
const answers: number[] = [];

beforeEach(() => {
  answers.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.endsWith('/answer')
        ? Response.json({}, { status: answers.shift() ?? 200 })
        : Response.json({ used: 1, max: 3 }),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('says that an answer was not sent, until it is sent again', async () => {
  answers.push(500);
  const view = render(<CommandRow message={message} messages={[message]} />);
  fireEvent.click(screen.getByRole('button', { name: /Iron/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent(failure);
  expect(screen.getByRole('button', { name: /Iron/ })).toBeEnabled();

  fireEvent.click(screen.getByRole('button', { name: /Iron/ }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.getByRole('button', { name: /Iron/ })).toBeDisabled();
  const answered = {
    ...message,
    command: { ...command, status: 'answered', option_id: 'iron' },
  } as StreamedChatMessage;
  view.rerender(<CommandRow message={answered} messages={[answered]} />);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('drops the message when the question was answered elsewhere', async () => {
  answers.push(409);
  const view = render(<CommandRow message={message} messages={[message]} />);
  fireEvent.click(screen.getByRole('button', { name: /Oak/ }));
  expect(await screen.findByText(failure)).toBeVisible();
  const answered = {
    ...message,
    command: { ...command, status: 'answered', option_id: 'iron' },
  } as StreamedChatMessage;
  view.rerender(<CommandRow message={answered} messages={[answered]} />);
  expect(screen.queryByText(failure)).toBeNull();
});
