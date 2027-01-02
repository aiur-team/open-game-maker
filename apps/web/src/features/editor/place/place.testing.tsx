import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { useStore } from 'zustand';

import type { ArenaUpdate, EditorCategory, SceneDoc } from '@ogm/contracts/browser';

import { useArena, type ArenaControls } from '../arena';
import type { GameFrameController } from '../frame';
import { MapEditor } from '../map/MapEditor';
import { EditorShell } from '../shell/EditorShell';
import { renderEditor } from '../shell/shell.testing';
import { useSceneSteps } from '../tools/scene-steps';
import { AssetCards } from './AssetCards';
import { PlaceLayer } from './PlaceLayer';
import { usePlacing } from './placing';

/** An arena whose monsters are the game's own Scout and what it approved, and whose props are its own. */
export const arenaCategories: EditorCategory[] = [
  {
    id: 'arena',
    label: 'Arena',
    icon: 'swords-crossed',
    canvas: 'arena',
    subcategories: [
      {
        id: 'monsters',
        label: 'Monsters',
        icon: 'monster',
        kind: 'assets',
        items: [
          { id: 'scout', label: 'Scout', asset: 't1:dungeon/scout@1', data: { hp: 7 } },
          { id: 'chief', label: 'Chief' },
        ],
        catalogue: { path: ['visual', 'lowpoly', 'kenney', 'monsters'] },
      },
      { id: 'props', label: 'Props', kind: 'assets', items: [{ id: 'crate', label: 'Crate' }] },
    ],
  },
];

export const asset = (id: string, title: string, extra: object = {}) => ({
  id,
  title,
  kind: 'sprite',
  pack: { id: /:([^/]+)/.exec(id)![1]!, title: 'Pack' },
  license: 'CC0',
  rights: { uses: ['in-game'], attribution: null },
  aiGenerated: false,
  usedIn: [],
  previews: { thumb: `/api/catalog/media/${encodeURIComponent(title)}.webp` },
  ...extra,
});

type Assets = {
  /** What the catalogue answers, whatever it was asked. */
  assets?: ReturnType<typeof asset>[] | ((request: Record<string, unknown>) => ReturnType<typeof asset>[]);
  approved?: string[];
  approvedPacks?: string[];
  /** The packs in the game's asset scope. */
  scope?: string[];
  /** Requests whose path ends like this fail. */
  failing?: string[];
  nextCursor?: string | null;
  /** What the game's own files were made from, as its lock file says. */
  originals?: Record<string, string[]>;
  /** The models of a map scene of 6 by 6 cells, by asset, and what is in it. */
  models?: Record<string, string>;
  drawn?: Partial<SceneDoc>;
};

/** The approved assets, the asset scope, the catalogue and any scene, as the API has them. Returns the browse requests. */
export function stubAssets(answers: Assets = {}) {
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const { pathname } = new URL(input, 'https://ogm.invalid');
      if (answers.failing?.some((end) => pathname.endsWith(end))) return Response.json({}, { status: 503 });
      if (pathname.endsWith('/allowlist'))
        return Response.json({
          assets: (answers.approved ?? []).map((id) => ({ id })),
          packRules: { packs: (answers.approvedPacks ?? []).map((id) => ({ id })), excluded: [] },
        });
      if (pathname.endsWith('/scope'))
        return Response.json({ resolved: { packs: answers.scope ?? ['dungeon'], only: [], excluded: [] } });
      if (pathname.endsWith('/editor/originals')) return Response.json({ originals: answers.originals ?? {} });
      const [, scene] = /\/editor\/scenes\/([^/]+)$/.exec(pathname) ?? [];
      if (scene)
        return Response.json({
          rev: 1,
          author: null,
          doc: {
            ...{ schemaVersion: 1, game: 'game', scene, packAdapter: 'models-3d', bounds: { width: 6, height: 6 } },
            ...{ layers: {}, objects: {}, hd2d: {}, ...answers.drawn },
          },
          sprites: {},
          models: answers.models ?? {},
        });
      const all = answers.assets ?? [];
      if (pathname.endsWith('/browser')) {
        const request = JSON.parse(String(init?.body)) as Record<string, unknown>;
        requests.push(request);
        return Response.json({
          trail: [],
          categories: [],
          packs: {},
          assets: typeof all === 'function' ? all(request) : all,
          nextCursor: request.cursor ? null : (answers.nextCursor ?? null),
          editorFilterApplied: true,
        });
      }
      const found = Array.isArray(all) && all.find(({ id }) => pathname.endsWith(`/assets/${encodeURIComponent(id)}`));
      return found ? Response.json(found) : Response.json({}, { status: 404 });
    }),
  );
  return requests;
}

type Refusal = { phase: 'edit'; operationId: string; message: string };

/**
 * The editor over a game, with the real arena and a live session, or with a map scene open over it. The stage is 400 by
 * 800 at (0, 44), and the panel covers it from 500 down. The game takes everything unless `project` or
 * `validatePlacement` says no.
 */
export function openEditor({
  project = vi.fn(async (): Promise<[number, number, number] | null> => [2, 0, 3]),
  validatePlacement = vi.fn(async () => ({ ok: true as const })),
  scene,
  holds,
  running,
  at = '/',
  slots = { assets: AssetCards, layers: [PlaceLayer] },
  ...props
}: Parameters<typeof renderEditor>[0] & {
  project?: (x: number, y: number, prefab?: string) => Promise<[number, number, number] | null>;
  validatePlacement?: GameFrameController['validatePlacement'];
  scene?: string;
  /** What a build that draws held things answers with; without it the game is an older one. */
  holds?: Pick<GameFrameController, 'holdThing' | 'releaseThing'>;
  /** What else the running build answers. */
  running?: Partial<GameFrameController>;
  /** The page's address. */
  at?: string;
} = {}) {
  usePlacing.setState({}, true);
  const stage = document.createElement('div');
  stage.getBoundingClientRect = () => new DOMRect(0, 44, 400, 800);
  document.body.append(stage);
  document.elementFromPoint = (_x, y) =>
    y < 500 ? (stage.querySelector('canvas[aria-label]') ?? stage) : document.body;
  let refuse: (failure: Refusal) => void = () => {};
  let applied: (result: { phase: 'close'; operationId: string }) => void = () => {};
  let sent = 0;
  const frame = {
    state: () => ({}),
    editorArena: vi.fn<(update: ArenaUpdate) => string>(() => `arena-${++sent}`),
    onArenaError: (callback: typeof refuse) => ((refuse = callback), () => {}),
    onArenaApplied: (callback: typeof applied) => ((applied = callback), () => {}),
    setMode: vi.fn(),
    select: vi.fn(),
    project,
    validatePlacement,
    ...(holds ? { drawsHeld: () => true, ...holds } : {}),
    ...(running as object),
  };
  const controller = frame as unknown as GameFrameController;
  // The shell's own helper makes its props; the arena is a hook, so it lives in the tree around the shell.
  const { shell, sessionStore, unmount } = renderEditor({
    categories: arenaCategories,
    ...(scene === undefined ? {} : { editorSearch: `scene=${scene}` }),
    ...props,
  });
  unmount();
  sessionStore.setState({ setSelection: (ids) => sessionStore.setState({ selection: [...ids] }) });
  let arena!: ArenaControls;
  type Seen = { playing: boolean; manifest: typeof shell.manifest };
  function Editor({ playing = shell.bar.playing, manifest = shell.manifest }: Partial<Seen>) {
    arena = useArena(controller, 'game', vi.fn());
    const session = useStore(sessionStore);
    // The game screen has its arena before the game is ready for an editor.
    const [ready, setReady] = useState(false);
    useEffect(() => setReady(true), []);
    const bar = { ...shell.bar, playing };
    const editor = useSceneSteps({ ...shell, manifest, bar, session, arena, frame: controller, compareRoot: stage });
    if (!ready) return null;
    return (
      <>
        <EditorShell {...editor} slots={slots} />
        {scene === undefined ? null : createPortal(<MapEditor gameId="game" scene={scene} />, stage)}
      </>
    );
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (seen?: Partial<Seen>) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <Editor {...seen} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree());
  return {
    ...view,
    /** The creator presses Play, or Edit again. */
    play: (playing: boolean) => view.rerender(tree({ playing })),
    /** The game's manifest is read again: it says the same, in new objects. */
    reread: () => view.rerender(tree({ manifest: structuredClone(shell.manifest) })),
    sessionStore,
    /** What Play does once the place is saved. */
    onPlay: shell.bar.onPlay,
    stage,
    frame,
    project,
    validatePlacement,
    arena: () => arena,
    /** The game has left the arena, as it was last told. */
    closed: () => act(() => applied({ phase: 'close', operationId: `arena-${sent}` })),
    /** The game's own arena takes the last change back. */
    refuse: () => act(() => refuse({ phase: 'edit', operationId: `arena-${sent}`, message: 'no room there' })),
  };
}
