import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  mount: vi.fn(() => ({ dispose: vi.fn() })),
  api: vi.fn(),
  design: vi.fn(),
  grant: vi.fn(),
}));
vi.mock('../../features/editor/frame', () => ({ mountGameFrame: mocks.mount }));
vi.mock('../../features/editor/api', () => ({ getBuildDesign: mocks.design, requestDraftGrant: mocks.grant }));
vi.mock('../../lib/api/client', () => ({ api: mocks.api }));
import { ReviewPlayTestScreen } from './screen';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.design.mockResolvedValue({ buildId: 'build-1', rev: 0, doc: {} });
  mocks.grant.mockResolvedValue({ grant: 'grant' });
});
function open(query: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/g/game/review-play-test?${query}`]}>
        <Routes>
          <Route path="/g/:gameId/review-play-test" element={<ReviewPlayTestScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('mounts the checked build with every playable scenario parameter', async () => {
  mocks.api.mockResolvedValue({ buildId: 'build-1', rev: 2, doc: {} });
  open('build=build-1&branch=main&rev=2&p.scenario=town%2Flantern-dusk&p.speed=slow&p.lead_in=start');
  const play = await screen.findByRole('button', { name: 'Play' });
  expect(play).toHaveClass('ogm-glass-orb', 'ogm-tone-go');
  expect(play).not.toHaveTextContent(/\S/);
  await waitFor(() => expect(play).toBeEnabled());
  fireEvent.click(play);
  await waitFor(() =>
    expect(mocks.mount).toHaveBeenCalledWith(
      expect.objectContaining({
        gameId: 'game',
        buildId: 'build-1',
        draftGrant: 'grant',
        params: { scenario: 'town/lantern-dusk', speed: 'slow', lead_in: 'start' },
      }),
    ),
  );
});

it('mounts the exact preview through its session-bound access alias', async () => {
  mocks.api.mockImplementation(async (path: string) =>
    path.endsWith('/previews')
      ? { previews: [{ ticket: '42', buildId: 'preview-1', accessId: 'bound' }] }
      : { rev: 0, doc: {} },
  );
  open('build=preview-1&preview=42');
  const play = await screen.findByRole('button', { name: 'Play' });
  await waitFor(() => expect(play).toBeEnabled());
  fireEvent.click(play);
  await waitFor(() =>
    expect(mocks.mount).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'bound', preview: true })),
  );
  expect(mocks.grant).not.toHaveBeenCalled();
});

it('refuses a branch snapshot when its build or revision changed', async () => {
  mocks.api.mockResolvedValue({ buildId: 'other', rev: 2, doc: {} });
  open('build=build-1&branch=main&rev=2&p.scenario=yard');
  expect(await screen.findByText('The game did not load.')).toBeVisible();
  expect(mocks.mount).not.toHaveBeenCalled();
});
