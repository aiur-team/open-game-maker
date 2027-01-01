import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, type InitialEntry } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GameMenuProvider } from '../../app/GameMenu';
import { ComposerAssetDrawer } from '../../features/build-chat/ComposerAssetDrawer';
import { EditorAssetBrowser } from '../../features/editor/EditorAssetBrowser';
import { SlotBrowser } from '../../features/editor/SlotBrowser';
import { CatalogueScreen } from '../../routes/catalogue/CatalogueScreen';
import { AllowlistScreen } from '../../routes/game/allowlist/AllowlistScreen';
import { stubAudio } from '../glass/asset-browser/audio.testing';
import { cornerRole } from '../glass/asset-browser/browser.testing';
import { resetLocalReviewDrafts } from './local-reviews';
import { openStep, packAssets, press, selectionBar, stubCatalogue } from './new-game-browser.testing';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' }, session: { id: 'session' } } }),
}));

function open(screenAt: ReactNode, url: InitialEntry = '/') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/g/:gameId/assets" element={screenAt} />
            <Route path="*" element={screenAt} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
}
const noop = () => {};
const music = {
  ...{ targets: 'global' as const, value: [{ id: 'rain-3' }], scopeLabel: 'Game' },
  control: {
    ...{ id: 'scene.music', label: 'Music', scope: 'global' as const, path: '/globals/scene.music' },
    ...{ widget: { kind: 'asset' as const, assetKind: 'music' as const, list: true }, default: [{ id: 'rain-3' }] },
  },
};

const pictures = packAssets('Knight', 'sprite', 3);
const sounds = packAssets('Rain', 'music', 3, { source: '/api/catalog/media/rain.ogg' });
const screens: [name: string, assets: typeof pictures, open: () => void][] = [
  ['New Game’s assets step', pictures, () => openStep('visual', 'pixel')],
  ['New Game’s sound step', sounds, () => openStep('audio', 'music')],
  ['the catalogue', pictures, () => open(<CatalogueScreen />, '/all/catalogue?game=game&browse=visual&browse=pixel')],
  [
    'the catalogue’s music',
    sounds,
    () => open(<CatalogueScreen />, '/all/catalogue?game=game&browse=audio&browse=music'),
  ],
  ['a game’s allowed assets', pictures, () => open(<AllowlistScreen />, '/g/game/assets')],
  ['the chat', pictures, () => open(<ComposerAssetDrawer draftKey="chat" onAttach={noop} onClose={noop} />)],
  ['the editor', pictures, () => open(<EditorAssetBrowser gameId="game" onAttach={noop} onClose={noop} />)],
  ['an editor slot', sounds, () => open(<SlotBrowser slot={music} gameId="game" onPick={noop} onClose={noop} />)],
];

beforeEach(() => void stubAudio());
afterEach(() => {
  cleanup();
  resetLocalReviewDrafts();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(screens)(
  'selects and rates assets in %s as on every other screen',
  { timeout: 30_000 },
  async (name, assets, openScreen) => {
    stubCatalogue(assets);
    openScreen();
    const [first, second, third] = assets.map(({ title }) => title) as [string, string, string];
    const button = (name: string | RegExp) => screen.getByRole(cornerRole(name), { name });

    // The corner of a card selects it, once several are being selected. Screens for picking assets start that way.
    const several = await screen.findByRole('button', { name: 'Select several' }, { timeout: 5000 });
    const startsWithPicking = !/catalogue|allowed/.test(name);
    expect(several).toHaveAttribute('aria-pressed', String(startsWithPicking));
    if (!startsWithPicking) fireEvent.click(several);
    await press(`Select ${first}`);
    const bar = selectionBar();
    expect(bar.getAllByRole('button').map((control) => control.getAttribute('aria-label'))).toEqual([
      'Clear the selection',
      'Thumbs up on the selection',
      'Thumbs down on the selection',
      'Add a note to the selection',
      expect.any(String),
    ]);

    // The rest of a card opens its window. An asset that is rated there leaves the selection as it was.
    fireEvent.click(button(new RegExp(`^Review ${second}`)));
    const review = within(screen.getByRole('dialog', { name: second }));
    fireEvent.click(review.getByRole('button', { name: 'Thumbs down' }));
    fireEvent.change(review.getByRole('textbox', { name: 'Note' }), { target: { value: 'Too loud' } });
    fireEvent.click(review.getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('button', { name: `Review ${second}, thumbs down, has a note` })).toBeVisible();
    expect(button(`Select ${first}`)).toHaveAttribute('aria-checked', 'true');
    expect(bar.getByText('1')).toBeVisible();

    // The bar rates the whole selection.
    fireEvent.click(button(`Select ${third}`));
    fireEvent.click(bar.getByRole('button', { name: 'Thumbs up on the selection' }));
    fireEvent.click(bar.getByRole('button', { name: 'Apply to the selection' }));
    // What was just allowed for a slot stays selected, because it still has to go in it.
    if (name === 'an editor slot') fireEvent.click(button('Clear the selection'));

    // Without a selection, the bar counts the ratings and opens them, newest first.
    fireEvent.click(await screen.findByRole('button', { name: 'Edit ratings, 2 thumbs up, 1 thumbs down, 1 note' }));
    const notes = within(screen.getByRole('dialog', { name: 'Ratings' })).getAllByRole('textbox');
    expect(notes.map((note) => note.getAttribute('aria-label'))).toEqual(
      [first, third, second].map((title) => `Note on ${title}`),
    );
    expect(notes[2]).toHaveValue('Too loud');
  },
);

// New Game's assets step has no search field: Kevin approved it that way (#3366). A game's own list has none either
// (ABAllowlist), so there the search belongs to "All assets".
it.each(screens.slice(1))(
  'searches the assets in %s as on every other screen',
  { timeout: 30_000 },
  async (name, assets, openScreen) => {
    const { pages } = stubCatalogue(assets);
    openScreen();
    const ownList = /allowed/.test(name);
    if (ownList) {
      const all = await screen.findByRole('button', { name: 'All assets' }, { timeout: 5000 });
      expect(screen.queryByRole('textbox', { name: /^Search/ })).toBeNull();
      fireEvent.click(all);
    }
    // The browser's own search starts as a magnifying glass beside Select several and opens to the field, in it
    // (#5174). The catalogue and New Game's sound step keep the field their screen shows.
    const own = !/catalogue|New Game/.test(name);
    if (own) fireEvent.click(await screen.findByRole('button', { name: 'Search' }, { timeout: 5000 }));
    const field = await screen.findByRole('textbox', { name: /^Search/ }, { timeout: 5000 });
    fireEvent.change(field, { target: { value: 'forest' } });
    await waitFor(() => expect(pages).toContainEqual(expect.objectContaining({ q: 'forest' })), { timeout: 5000 });
    if (own) {
      expect(field).toHaveFocus();
      expect(screen.getByRole('button', { name: 'Dictate' })).toBeInTheDocument();
      // The X empties it and closes it.
      fireEvent.click(screen.getByRole('button', { name: 'Close the search' }));
      expect(screen.queryByRole('textbox', { name: /^Search/ })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Search' }));
      expect(screen.getByRole('textbox', { name: /^Search/ })).toHaveValue('');
      fireEvent.change(screen.getByRole('textbox', { name: /^Search/ }), { target: { value: 'forest' } });
    }
    if (!ownList) return;
    // The search nobody can see any more does not thin out the game's own list.
    fireEvent.click(screen.getByRole('button', { name: 'Allowed' }));
    expect(screen.queryByRole('textbox', { name: /^Search/ })).toBeNull();
    expect(await screen.findByRole('button', { name: new RegExp(`^Review ${assets[0]!.title}`) })).toBeVisible();
    expect(pages.at(-1)).not.toHaveProperty('q');
  },
);

it('keeps unsent ratings in the catalogue with the chat they are for', { timeout: 30_000 }, async () => {
  stubCatalogue(pictures);
  const openCatalogue = (from?: string) => {
    cleanup();
    const search = '?browse=visual&browse=pixel';
    open(<CatalogueScreen />, { pathname: '/all/catalogue', search, state: { from } });
  };
  openCatalogue('/new');
  await press('Review Knight 1');
  const review = within(screen.getByRole('dialog', { name: 'Knight 1' }));
  fireEvent.click(review.getByRole('button', { name: 'Thumbs up' }));
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  expect(await screen.findByRole('button', { name: 'Send 1 review to the agent' })).toBeVisible();

  // Anywhere else, the creator's own chat gets them.
  openCatalogue('/all');
  await waitFor(() => expect(screen.getByRole('button', { name: /^Review Knight 1/ })).toBeVisible(), {
    timeout: 5000,
  });
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull());
  openCatalogue('/new');
  expect(await screen.findByRole('button', { name: 'Review Knight 1, thumbs up' }, { timeout: 5000 })).toBeVisible();
});
