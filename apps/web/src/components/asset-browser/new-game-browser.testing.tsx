import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { vi } from 'vitest';

import { NewGameAssetStep } from '../../routes/new/NewGameAssetStep';
import { useNewGameAssetChoices } from '../../routes/new/useNewGameAssetChoices';
import { GlassButton } from '../glass';
import { cornerRole } from '../glass/asset-browser/browser.testing';
import type { BrowseParams } from './data';

/** Numbered assets of one pack, as the catalogue lists them. */
export const packAssets = (
  title: string,
  kind: 'music' | 'sprite',
  count: number,
  previews: { thumb?: string; source?: string } = {},
) =>
  Array.from({ length: count }, (_, index) => ({
    id: `${title.toLowerCase()}-${index + 1}`,
    title: `${title} ${index + 1}`,
    kind,
    pack: { id: title.toLowerCase(), title },
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], attribution: null },
    previews,
    usedIn: [],
  }));

const named = (id: string) => ({ id, label: id.charAt(0).toUpperCase() + id.slice(1) });

/**
 * A catalogue that lists 48 assets a page, or the first few without counts, like the server.
 * `whole` changes its answer when a whole list is asked for at once.
 */
export function stubCatalogue(
  assets: ReturnType<typeof packAssets>,
  whole: { status?: number; generation?: string; nextCursor?: string } = {},
) {
  const pages: (BrowseParams & { cursor?: string })[] = [];
  const saved: { path: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/assets/allowlist') && !init?.body) return Response.json({ assets: [], dislikes: [] });
      if (url.endsWith('/packs')) return Response.json({ packs: assets.map(({ pack }) => pack) });
      if (url.endsWith('/games/game')) return Response.json({ id: 'game', title: 'Goblin Cellar' });
      if (!init?.body) return Response.json([]);
      const body = JSON.parse(String(init.body)) as (typeof pages)[number];
      if (!url.endsWith('/browser')) {
        saved.push({ path: url, body });
        return Response.json({ ok: true });
      }
      pages.push(body);
      if (body.limit && whole.status) return new Response(null, { status: whole.status });
      const matches = assets.filter(
        ({ id, pack }) =>
          (!body.packs?.length || body.packs.includes(pack.id)) &&
          (!body.allowed?.ids.length || body.allowed.ids.includes(id) || body.allowed.packs.includes(pack.id)),
      );
      const start = Number(body.cursor ?? 0);
      const end = start + (body.limit ?? 48);
      const packs: Record<string, number> = {};
      if (!body.cursor && !body.limit) for (const { pack } of matches) packs[pack.id] = (packs[pack.id] ?? 0) + 1;
      return Response.json({
        generation: 'one',
        trail: body.path.map(named),
        categories: [],
        packs,
        assets: matches.slice(start, end),
        nextCursor: end < matches.length ? String(end) : null,
        editorFilterApplied: !!body.editorKind,
        ...(body.limit ? whole : {}),
      });
    }),
  );
  return { pages, saved };
}

function Step({ start }: { start: readonly string[] }) {
  const assets = useNewGameAssetChoices();
  const [path, setPath] = useState(start);
  const [open, setOpen] = useState(true);
  return (
    <>
      {open && (
        <NewGameAssetStep
          sound={start[0] === 'audio'}
          assets={assets}
          path={path}
          onPathChange={setPath}
          onPreview={() => {}}
        />
      )}
      <GlassButton onClick={() => setOpen(false)}>Leave the step</GlassButton>
      <data data-testid="choices" value={JSON.stringify(assets.preferences)} />
    </>
  );
}

/** Opens New Game's own asset step on a category. */
export const openStep = (...start: string[]) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Step start={start} />
    </QueryClientProvider>,
  );

/** What the new game would be planned from: each asset's rating and note. */
export const choices = () =>
  Object.fromEntries(
    (
      JSON.parse(screen.getByTestId<HTMLDataElement>('choices').value) as {
        name: string;
        review?: string;
        note?: string;
      }[]
    ).map(({ name, review, note }) => [name, note ? [review, note] : review]),
  );

export const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole(cornerRole(name), { name }, { timeout: 5000 }));
export const selectionBar = () => within(screen.getByRole('group', { name: 'Asset selection' }));
