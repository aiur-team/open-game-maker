import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { CommandReviewEntry } from '@ogm/contracts';

import { HistoricalReviewCard } from './HistoricalReviewCard';
import * as request from './request-review';

const entry: CommandReviewEntry = {
  id: 'r_1',
  game_id: 'g_1',
  job_id: null,
  ticket: '1',
  title: 'Frog',
  command_id: 'c_1',
  decision_id: 'd_1',
  question: 'Which frog?',
  option_id: 'b',
  likes: [
    { option_id: 'a', label: 'Small frog', note: 'Good eyes' },
    { option_id: 'b', label: 'Big frog' },
  ],
  dislikes: [
    { option_id: 'c', label: 'Toad', reason: 'Needs changes: too dark' },
    { option_id: 'd', label: 'Newt', reason: null },
  ],
  notes: 'Keep the pond',
  at: '2026-12-30T10:00:00.000Z',
};
const card = (saved: CommandReviewEntry, on: '' | '1') => {
  vi.stubEnv('VITE_AIUR_REQUESTS', on);
  return renderToStaticMarkup(
    <HistoricalReviewCard title="Which frog?" rowKey="r" entry={saved} choice="Big frog" image="/frog.png" />,
  );
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each<[string, CommandReviewEntry, boolean]>([
  ['with ratings and notes', entry, true],
  ['that liked nothing but names an option', { ...entry, likes: [], option_id: 'c' }, true],
  ['that cannot be read whole', { ...entry, dislikes: [{ option_id: 'a', label: 'Small frog', reason: null }] }, false],
])('draws the same card through Aiur’s Request for an answer %s', (_name, saved, isRead) => {
  const read = vi.spyOn(request, 'readAnswer');
  const today = card(saved, '');
  expect(read).not.toHaveBeenCalled();
  expect(card(saved, '1')).toBe(today);
  expect(read.mock.results[0]!.value !== undefined).toBe(isRead);
});
