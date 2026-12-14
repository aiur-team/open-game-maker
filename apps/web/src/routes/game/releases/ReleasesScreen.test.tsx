import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rawControls } from '../../../test/library-controls';

import type { Build, Release } from '@ogm/contracts/browser';

import type { VersionBranch } from '../versions/rules';
import { ReleasesScreen, releaseStates } from './ReleasesScreen';

const main: VersionBranch = {
  id: 'branch_main',
  gameId: 'game',
  name: 'main',
  gitRef: 'refs/heads/main',
  forkPoint: null,
  headRev: 4,
  latestBuildId: 'build_main',
  status: 'active',
  createdBy: 'user',
  createdAt: '2026-11-01T00:00:00.000Z',
  version: '2.1.0',
};

const tested: Build = {
  id: 'build_main',
  gameId: 'game',
  branchId: 'branch_main',
  gitSha: 'a'.repeat(40),
  sdkVersion: '1.0.0',
  saveSchemaVersion: 1,
  achievementCatalogHash: 'b'.repeat(64),
  status: 'tested',
  artifact: 'present',
  createdAt: '2026-11-01T01:00:00.000Z',
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ReleasesScreen', () => {
  it('disables publishing for a read-only viewer', async () => {
    stubReleaseApi([main], [tested]);
    renderScreen('/g/game/releases?v=branch_main', true);
    expect(await screen.findByRole('button', { name: 'Publish' }, { timeout: 5_000 })).toBeDisabled();
  }, 15_000);
  it('offers Publish only on main with its tested latest build', async () => {
    stubReleaseApi([main], [tested]);
    const view = renderScreen('/g/game/releases?v=branch_main');

    expect(await screen.findByRole('button', { name: 'Publish' }, { timeout: 5_000 })).toBeEnabled();

    view.unmount();
    const side = { ...main, id: 'branch_side', name: 'side', latestBuildId: 'build_side' };
    stubReleaseApi([main, side], [{ ...tested, id: 'build_side', branchId: 'branch_side' }]);
    renderScreen('/g/game/releases?v=branch_side');

    expect(await screen.findByRole('heading', { name: 'Releases' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
  }, 15_000);

  it('waits for repository visibility before enabling Publish', async () => {
    let resolveGame!: (response: Response) => void;
    const gameResponse = new Promise<Response>((resolve) => {
      resolveGame = resolve;
    });
    stubReleaseApi([main], [tested], { gameResponse });
    renderScreen('/g/game/releases?v=branch_main');

    const publish = await screen.findByRole('button', { name: 'Publish' });
    expect(publish).toBeDisabled();

    await act(async () =>
      resolveGame(
        json({
          id: 'game',
          ownerId: 'user',
          title: 'Goblin Cellar',
          visibility: 'private',
          repoVisibility: 'public',
        }),
      ),
    );

    await waitFor(() => expect(publish).toBeEnabled());
    fireEvent.click(publish);
    expect(await screen.findByText('These words will be public.')).toBeVisible();
  });

  it('does not describe an unavailable release history as empty', async () => {
    stubReleaseApi([main], [tested], { releaseStatus: 503 });
    renderScreen('/g/game/releases?v=branch_main');

    expect(await screen.findByRole('alert')).toHaveTextContent('Releases unavailable');
    expect(screen.queryByText('Nothing published yet.')).not.toBeInTheDocument();
  });

  it('shows the checks and source build for a publish attempt', async () => {
    stubReleaseApi([main], [tested]);
    renderScreen('/g/game/releases?v=branch_main');
    expect(await screen.findByRole('heading', { name: 'Publish checks' })).toBeVisible();
    expect(screen.getByText(/pnpm run test: passed/)).toBeVisible();
    expect(screen.getByText(/Build build_main/)).toBeVisible();
    expect(screen.getByText(/390x844/)).toBeVisible();
  });

  // Kevin 2026-11-26: the last 1-2 published versions stay playable; older ones are kept as history only.
  it('keeps the live release and the one before it playable, older ones history only', async () => {
    stubReleaseApi([main], [tested], {
      releases: [release(1, 'build_1'), release(2, 'build_2'), release(3, 'build_3')],
    });
    renderScreen('/g/game/releases?v=branch_main');

    const live = await screen.findByRole('article', { name: '1.3.0 release' });
    expect(live).toHaveTextContent('Live');
    const kept = screen.getByRole('article', { name: '1.2.0 release' });
    expect(kept).toHaveTextContent('Kept');
    expect(screen.getByRole('button', { name: 'Roll back to 1.2.0' })).toBeEnabled();
    const old = screen.getByRole('article', { name: '1.1.0 release' });
    expect(old).toHaveTextContent('History only');
    expect(within(old).queryByRole('button', { name: /^Play\b/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Roll back to 1.1.0' })).not.toBeInTheDocument();

    const play = within(kept).getByRole('button', { name: 'Play' });
    expect(play).not.toHaveTextContent(/\S/);
    fireEvent.click(play);
    expect(await screen.findByText('Game ?build=build_2')).toBeVisible();
  });

  it('lets a read-only viewer play kept releases but not roll back', async () => {
    stubReleaseApi([main], [tested], { releases: [release(1, 'build_1'), release(2, 'build_2')] });
    renderScreen('/g/game/releases?v=branch_main', true);

    const kept = await screen.findByRole('article', { name: '1.1.0 release' });
    expect(within(kept).getByRole('button', { name: 'Play' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Roll back to 1.1.0' })).toBeDisabled();
  });
});

describe('releaseStates', () => {
  it('counts kept builds, not releases, so a rollback does not push the previous build into history', () => {
    // Newest first: v4 rolled back to v2's build, so v2 is the live build and v3 is the one before it.
    const history = [
      release(4, 'build_2', 'rollback'),
      release(3, 'build_3'),
      release(2, 'build_2'),
      release(1, 'build_1'),
    ];
    expect([...releaseStates(history).values()]).toEqual(['Live', 'Kept', 'Kept', 'History only']);
  });
});

function GameProbe() {
  const { search } = useLocation();
  return <p>Game {search}</p>;
}

function release(seq: number, buildId: string, kind: Release['kind'] = 'publish'): Release {
  return {
    id: `rel_${seq}`,
    gameId: 'game',
    seq,
    version: `1.${seq}.0`,
    buildId,
    snapshotId: `snap_${seq}`,
    gitTag: `v1.${seq}.0`,
    kind,
    changelog: { summary: `Release ${seq}`, items: [] },
    publishedBy: 'user',
    publishedAt: `2026-11-0${seq}T00:00:00.000Z`,
  };
}

function renderScreen(entry: string, readOnly = false) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route element={<Outlet context={{ readOnly }} />}>
            <Route path="/g/:gameId/releases" element={<ReleasesScreen />} />
          </Route>
          <Route path="/g/:gameId" element={<GameProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function stubReleaseApi(
  branches: VersionBranch[],
  builds: Build[],
  options: { gameResponse?: Promise<Response>; releaseStatus?: number; releases?: Release[] } = {},
) {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL | Request) => {
      const path = input.toString();
      if (path.endsWith('/branches')) return Promise.resolve(json({ branches }));
      if (path.endsWith('/builds')) return Promise.resolve(json({ builds }));
      if (path.endsWith('/publish-checks'))
        return Promise.resolve(
          json({
            records: [
              {
                id: 'pc_1',
                gitSha: 'a'.repeat(40),
                buildId: 'build_main',
                surface: 'game',
                sizes: ['390x844'],
                checks: [{ name: 'pnpm run test', result: 'passed' }],
                result: 'passed',
                publishResult: 'published',
                createdAt: '2026-11-01T00:00:00Z',
              },
            ],
          }),
        );
      if (path.endsWith('/releases')) {
        const status = options.releaseStatus ?? 200;
        return Promise.resolve(
          status === 200 ? json({ releases: options.releases ?? [] }) : json({ error: 'unavailable' }, status),
        );
      }
      if (path.endsWith('/games/game')) {
        return (
          options.gameResponse ??
          Promise.resolve(
            json({
              id: 'game',
              ownerId: 'user',
              title: 'Goblin Cellar',
              visibility: 'private',
              repoVisibility: 'private',
            }),
          )
        );
      }
      return Promise.resolve(json({ error: 'not_found' }, 404));
    }),
  );
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

// Core #2423: release cards, their state labels and actions come from the UI library.
it('builds the release history from the UI library', async () => {
  stubReleaseApi([main], [tested], { releases: [release(1, 'build_1'), release(2, 'build_2')] });
  renderScreen('/g/game/releases?v=branch_main');

  const live = await screen.findByRole('article', { name: '1.2.0 release' });
  expect(live).toHaveClass('ogm-glass-pane');
  expect(within(live).getByText('Live')).toHaveClass('ogm-glass-tag');
  expect(within(screen.getByRole('region', { name: 'Published release' })).getByText('Published')).toHaveClass(
    'ogm-glass-status',
  );
  expect(screen.getByRole('button', { name: 'Roll back to 1.1.0' })).toHaveClass('ogm-glass-button');
  expect(rawControls()).toEqual([]);
}, 15_000);

// Core #1453 round 2 (Kevin 2026-12-10: "this does not at all match our existing UI library, glass panes, back
// buttons"): Releases sits on the glass page with the library's back orb, which returns to the selected version.
it('puts Releases on the glass page with the back orb', async () => {
  stubReleaseApi([main], [tested], { releases: [release(1, 'build_1')] });
  const { container } = renderScreen('/g/game/releases?v=branch_main');

  await screen.findByRole('article', { name: '1.1.0 release' });
  expect(container.querySelector('.settings-glass')).not.toBeNull();
  const back = screen.getByRole('button', { name: 'Back' });
  expect(back).toHaveClass('ogm-glass-orb');
  fireEvent.click(back);
  expect(await screen.findByText('Game ?v=branch_main')).toBeVisible();
}, 15_000);
