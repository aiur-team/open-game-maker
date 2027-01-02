import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { RequestsEntry } from './RequestsEntry';

afterEach(cleanup);

// Issue 5185: with nothing open the icon is no orange alarm; with something open it is.
it('marks the row quiet only when no request is open', () => {
  const { rerender } = render(<RequestsEntry count={0} onClick={() => {}} />);
  expect(screen.getByRole('button', { name: 'Requests, 0 open' })).toHaveAttribute('data-none');
  rerender(<RequestsEntry count={2} onClick={() => {}} />);
  expect(screen.getByRole('button', { name: 'Requests, 2 open' })).not.toHaveAttribute('data-none');
});
