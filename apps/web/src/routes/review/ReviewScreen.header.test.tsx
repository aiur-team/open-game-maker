import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { command, state, renderScreen } from './ReviewScreen.test.fixture';

describe('the header of a question', () => {
  it('has close, its title and the chat, and its place only beside other questions', () => {
    renderScreen();
    const head = screen.getByRole('button', { name: 'Show in chat' }).closest('.review-screen-head')!;
    expect(within(head as HTMLElement).getByRole('button', { name: 'Close' })).toBeVisible();
    expect(within(head as HTMLElement).getByRole('heading', { level: 1 })).toBeVisible();
    expect(head).not.toHaveTextContent(/\d of \d/);
  });
});

// "Skip" on picture questions led to the next one; the arrows do that on every question now.
it('leads to the other questions without an answer', () => {
  state.commands = [
    command,
    { ...command, command_id: 'cp_2', decision_id: 'd_2', title: 'Pick a sky', review_number: 2 },
  ];
  renderScreen();
  expect(screen.getByText('1 of 2')).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Next question' }));
  expect(screen.getByRole('heading', { name: 'Pick a sky' })).toBeVisible();
  expect(screen.getByText('2 of 2')).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Previous question' }));
  expect(screen.getByRole('heading', { name: 'Pick a hero' })).toBeVisible();
});
