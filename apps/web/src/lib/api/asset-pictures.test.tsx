import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { CreatorCommand, GameCommand, ResourceGame } from '@ogm/contracts/browser';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterAll, expect, it, vi } from 'vitest';

import { ReportReview } from '../../features/commands-inbox/ReportReview';
import { ResourceGameWork } from '../../features/energy/ResourceGames';
import { UsedByGame } from '../../features/energy/UsedBy';
import { EditMenuTaskRows } from '../../features/game-menu/EditMenuTaskRows';
import { reviewCards } from '../../features/game-menu/model';
import { ReviewCommandCard } from '../../features/worker-builds/ReviewCommandCard';

/* Where production differs from a test: the app host answers 404 for every picture, the asset host has them (#3724). */
const picture = vi.hoisted(() => {
  vi.resetModules();
  vi.stubEnv('VITE_ASSET_ORIGIN', 'https://assets.example.test');
  return `${window.location.origin}/blobs/sha256/${'a'.repeat(64)}`;
});
afterAll(() => vi.unstubAllEnvs());

const game: ResourceGame = {
  id: 'g_cellar',
  slug: 'goblin-cellar',
  title: 'Goblin Cellar',
  imageUrl: picture,
  mineralsPercent: 1,
  gasPercent: 1,
  active: [{ id: 'j_torch', title: 'Torch', imageUrl: picture, mineralsPercent: 1, gasPercent: null }],
  previous: [],
};
vi.mock('../../features/energy/api', () => ({
  useResourceContexts: () => ({ isPending: false, isError: false, data: { games: [game] } }),
}));
vi.mock('../../features/editor/api', () => ({
  getGame: async () => ({ id: 'g1', title: 'Goblin Cellar', logoUrl: picture }),
}));
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  api: () => new Promise(() => {}),
}));

const command: GameCommand = {
  job_id: null,
  ticket: '42',
  title: 'Sky',
  command_id: 'cp_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  decision_id: 'dec_0123456789abcdef',
  version: 1,
  question: 'Which sky?',
  options: ['day', 'night'].map((id) => ({ id, label: id, media: { url: picture, width: 8, height: 8 } })),
  blocking: false,
  opened_at: '2026-12-16T00:00:00.000Z',
};
const report: GameCommand = {
  ...command,
  options: [],
  report: {
    reporter: { role: 'player', name: 'Maya' },
    created_at: '2026-12-14T12:00:00.000Z',
    text: 'The door is stuck.',
    build_label: 'Older build',
    mode: 'play',
    device: 'iPhone, Safari',
    diagnostics: [],
  },
};
const nothing = () => {};

it.each<[string, number, () => ReactNode]>([
  ['a picture question', 2, () => <ReviewCommandCard command={command as CreatorCommand} onAnswered={nothing} />],
  [
    'the tasks in the Edit menu',
    1,
    () => (
      <EditMenuTaskRows
        cards={[{ key: 'k', title: 'Sky', sub: '', image: picture, command: command as CreatorCommand }]}
        decisions={[]}
        onReview={nothing}
        onDecision={nothing}
      />
    ),
  ],
  ['the games in Budget', 1, () => <UsedByGame />],
  ['a game’s tasks in its editor', 1, () => <ResourceGameWork gameId="g_cellar" wide />],
  ['a bug report', 1, () => <ReportReview gameId="g1" command={report} onClose={nothing} onAnswered={nothing} />],
])('loads the pictures of %s from the asset host', async (_name, count, element) => {
  const { container } = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{element()}</MemoryRouter>
    </QueryClientProvider>,
  );
  const pictures = () => [...container.querySelectorAll('img')].filter((image) => image.src.includes('/blobs/'));
  await vi.waitFor(() => expect(pictures()).toHaveLength(count));
  for (const image of pictures()) {
    expect(new URL(image.src).origin).toBe('https://assets.example.test');
    expect(image.crossOrigin).toBe('anonymous');
  }
});

it('gives a task’s row the picture of its request on the asset host', () => {
  const [card] = reviewCards([], [command as CreatorCommand], []);
  expect(new URL(card!.image!).origin).toBe('https://assets.example.test');
});
