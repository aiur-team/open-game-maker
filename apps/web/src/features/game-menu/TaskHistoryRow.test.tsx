// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { TaskHistoryRow } from './TaskHistoryRow';

afterEach(cleanup);

const row = (choice: string) => (
  <TaskHistoryRow item={{ id: choice, title: 'Torches', at: '2026-12-26T10:00:00Z', choice, summary: '' }} now={0} />
);

it('shows a change request with the button’s word and not in the colour of done', () => {
  render(row('Picked Needs work'));
  expect(screen.getByText('Needs changes').className).toContain('wait');
  cleanup();
  render(row('Picked Blue'));
  expect(screen.getByText('Picked Blue').className).toContain('done');
});
