import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { Bar } from './Bar';
import { buildChatJob } from './test-fixtures';

afterEach(() => cleanup());

it('shows average progress when active reservations round to zero units', () => {
  const jobs = [
    buildChatJob({ id: 'j_1', reservationUnits: 0, progressPercent: 20 }),
    buildChatJob({ id: 'j_2', reservationUnits: 0, progressPercent: 80 }),
    buildChatJob({ id: 'j_3', state: 'done', reservationUnits: 0, progressPercent: 100 }),
  ];
  render(<Bar jobs={jobs} expanded={false} onToggle={vi.fn()} />);
  expect(screen.getByText('50%')).toBeInTheDocument();
});
