import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { GameEditor } from './GameEditor';
import { renderEditor } from './shell/shell.testing';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const track = (id: string, title: string) => ({
  id,
  title,
  kind: 'music',
  pack: { id: 'pack', title: 'Pack' },
  license: 'CC0-1.0',
  rights: { uses: ['in-game'], attribution: null },
  previews: { source: `/api/catalog/media/${id}` },
  usedIn: [],
});
const slot = (id: string, label: string) => ({
  id,
  label,
  scope: 'global',
  path: `/globals/${id}`,
  widget: { kind: 'asset', assetKind: 'music' },
  default: { id: 'current' },
});
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

it('approves a track from all assets and uses it, without leaving the editor', async () => {
  const catalogue = [track('current', 'Current'), track('added', 'New track')];
  const approved = ['current'];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (url.endsWith('/assets/allowlist')) {
        if (init?.method !== 'POST') return Response.json({ assets: approved.map((id) => ({ id })) });
        approved.push(...body.ids);
        return Response.json({ ok: true, sha: 'commit' });
      }
      if (url !== '/api/catalog/browser') return Response.json({ packs: [], nodes: [] });
      return Response.json({
        assets: catalogue.filter(({ id }) => !body.allowed || body.allowed.ids.includes(id)),
        ...{ categories: [], trail: [], packs: { pack: 2 }, nextCursor: null, editorFilterApplied: true },
      });
    }),
  );
  const onCommand = vi.fn();
  const sound = { id: 'music', label: 'Tracks', kind: 'controls', controls: ['scene.music', 'scene.ambient'] } as const;
  const { shell, unmount } = renderEditor({ onCommand });
  unmount();
  /* Its panels are the real ones. */
  const own = { ...shell, slots: undefined };
  const manifest = {
    ...shell.manifest,
    controls: [slot('scene.music', 'Music'), slot('scene.ambient', 'Ambient music')],
    editorCategories: [
      { id: 'sound', label: 'Sound', icon: 'music-note', subcategories: [{ ...sound, controls: [...sound.controls] }] },
    ],
  } as GameManifest;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <GameEditor {...own} manifest={manifest} compareRoot={document.body} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const add = (place: string) =>
    fireEvent.click(
      within(screen.getByRole('region', { name: place })).getByRole('button', { name: 'Add from the catalogue' }),
    );

  add('Music');
  expect(await screen.findByRole('checkbox', { name: /^Select Current/u })).toBeVisible();
  expect(screen.queryByRole('checkbox', { name: 'Select New track' })).toBeNull();

  press('All assets');
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select New track' }));
  expect(screen.getByRole('button', { name: 'Use for Music' })).toBeDisabled();
  press('Thumbs up on the selection');
  press('Apply to the selection');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Use for Music' })).toBeEnabled());
  expect(onCommand).not.toHaveBeenCalled();
  press('Use for Music');
  expect(onCommand).toHaveBeenCalledExactlyOnceWith({
    op: 'set',
    control: 'scene.music',
    targets: 'global',
    value: { id: 'added' },
  });
  expect(screen.queryByRole('region', { name: 'Use for Music' })).toBeNull();

  // The other slot starts over, at what the game now approves.
  add('Ambient music');
  expect(await screen.findByRole('checkbox', { name: /^Select New track/u })).toHaveAttribute('aria-checked', 'false');
  expect(screen.getByRole('button', { name: 'Allowed' })).toHaveAttribute('aria-pressed', 'true');
});
