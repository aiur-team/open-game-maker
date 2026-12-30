import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { EditorChrome } from './EditorChrome';
import type { EditorSessionState } from './session';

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
  const unused = { onTool: vi.fn(), onUndo: vi.fn(), onRedo: vi.fn(), onDelete: vi.fn(), onDuplicate: vi.fn() };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EditorChrome
        gameId="game"
        manifest={
          {
            palette: { categories: [], items: [] },
            tools: [],
            controls: [slot('scene.music', 'Music'), slot('scene.ambient', 'Ambient music')],
          } as unknown as GameManifest
        }
        session={
          {
            doc: { schemaVersion: 1, globals: {}, entities: {} },
            selection: [],
            readOnly: false,
            tool: 'select',
          } as unknown as EditorSessionState
        }
        onCommand={onCommand}
        onInstanceCount={vi.fn()}
        {...unused}
      />
    </QueryClientProvider>,
  );

  press('Settings');
  press('Music');
  expect(await screen.findByRole('checkbox', { name: 'Select Current, thumbs up' })).toBeVisible();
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
  press('Ambient music');
  expect(await screen.findByRole('checkbox', { name: 'Select New track, thumbs up' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  expect(screen.getByRole('button', { name: 'Allowed' })).toHaveAttribute('aria-pressed', 'true');
});
