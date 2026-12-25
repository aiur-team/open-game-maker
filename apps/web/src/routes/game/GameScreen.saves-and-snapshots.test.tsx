import { QueryClient } from '@tanstack/react-query';
import { packImportedSave, type SaveSlot } from '@ogm/contracts/browser';
import {
  editorApi,
  host,
  mapEditor,
  renderGame,
  readyPlayFrame,
  mockPublishedBuild,
  playerSave,
  session,
} from './GameScreen.test.fixture';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { SaveRecoveryApi } from './save-recovery';

it('opens an unpinned review scenario from the published build for the owner', async () => {
  editorApi.getOptionalPublished.mockResolvedValue({
    available: true,
    modified: true,
    value: { gameId: 'game', buildId: 'published', id: 'release' },
  });
  editorApi.getBuildDesign.mockResolvedValue({
    rev: 0,
    buildId: 'published',
    doc: { schemaVersion: 1, globals: {}, entities: {} },
  });
  renderGame('/g/game?scenario=combat-chain&mode=play&slice=1');
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  expect(host.mountGameFrame.mock.lastCall?.[0]).toMatchObject({
    buildId: 'published',
    params: { scenario: 'combat-chain' },
  });
  expect(editorApi.getDesignSnapshot).not.toHaveBeenCalled();
});

it('does not open editor design from an unpinned review link after unpublishing', async () => {
  editorApi.getOptionalPublished.mockResolvedValue({ available: false });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  const key = ['design', 'game', 'main', 'owner', undefined, true, false];
  const snapshot = { rev: 0, buildId: 'draft', doc: { schemaVersion: 1, globals: {}, entities: {} } };
  client.setQueryData([...key, 'public-play'], { snapshot, release: { available: false } });
  client.setQueryData([...key, 'published-scenario'], {
    snapshot: { ...snapshot, buildId: 'published' },
    release: { available: true, modified: true, value: { gameId: 'game', buildId: 'published', id: 'release' } },
  });
  renderGame('/g/game?scenario=combat-chain&mode=play&slice=1', client);
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
  expect(editorApi.getOptionalPublished).toHaveBeenCalled();
  expect(editorApi.getDesignSnapshot).not.toHaveBeenCalled();
  expect(host.mountGameFrame).not.toHaveBeenCalled();
});

it('leaves the solo away snapshot intact when a scenario closes', async () => {
  const stored = JSON.stringify({
    buildId: 'build',
    userId: 'owner',
    branch: 'main',
    save: { saveSchemaVersion: 1, data: { room: 4 } },
  });
  sessionStorage.setItem('ogm.away.game', stored);
  renderGame('/g/game?mode=play&scenario=combat-chain');
  await readyPlayFrame(undefined, true);
  expect(host.controller.pause).not.toHaveBeenCalled();
  act(() => {
    window.dispatchEvent(new Event('pagehide'));
    expect(host.controller.pause).toHaveBeenCalled();
  });
  expect(sessionStorage.getItem('ogm.away.game')).toBe(stored);
  sessionStorage.removeItem('ogm.away.game');
  act(() => window.dispatchEvent(new Event('pagehide')));
  expect(sessionStorage.getItem('ogm.away.game')).toBeNull();
});

it('files a bug without attempting an unsupported external-game snapshot', async () => {
  mockPublishedBuild();
  const fetchSpy = vi.fn(
    async () =>
      new Response(JSON.stringify({ reportId: 'r1', signature: 's', route: 'platform' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
  );
  vi.stubGlobal('fetch', fetchSpy);
  const captureSave = vi.fn(async () => ({ saveSchemaVersion: 1, data: null }));
  Object.assign(host.controller, { captureSave });
  editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'another-player' });
  try {
    renderGame();
    await readyPlayFrame(undefined, false, [], true, { capabilities: ['external-game', 'no-snapshot'] });
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe the issue' }), {
      target: { value: 'The door is stuck' },
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/api/v1/reports', expect.anything()));
    expect(captureSave).not.toHaveBeenCalled();
    expect(editorApi.createPlaySnapshot).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(host.controller, 'captureSave');
    vi.unstubAllGlobals();
  }
});

it('shares a link to this moment from the menu', async () => {
  mockPublishedBuild();
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } });
  const save = { saveSchemaVersion: 2, data: { room: 4 } };
  const editorDesign = {
    rev: 7,
    buildId: 'build',
    doc: { schemaVersion: 1, globals: { gravity: 77 }, entities: {} },
  };
  editorApi.getDesignSnapshot.mockResolvedValue({ ...editorDesign, snapshotPermit: 'permit' });
  Object.assign(host.controller, { captureSave: vi.fn(async () => save), captureDesign: () => editorDesign });
  editorApi.createPlaySnapshot.mockResolvedValue({ id: 'snap_2', gameId: 'game', buildId: 'build' });
  try {
    renderGame();
    await waitFor(() =>
      expect(host.mountGameFrame).toHaveBeenLastCalledWith(expect.objectContaining({ build: 'published' })),
    );
    await readyPlayFrame();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Share this moment' })[0]!);
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/g/game?build=build&snapshot=snap_2`),
    );
    expect(editorApi.createPlaySnapshot).toHaveBeenCalledWith(
      'game',
      expect.objectContaining({
        buildId: 'build',
        name: expect.stringMatching(/^Goblin Cellar · /u),
        save,
        editorDesign,
        snapshotPermit: 'permit',
      }),
    );
  } finally {
    Reflect.deleteProperty(host.controller, 'captureSave');
    Reflect.deleteProperty(host.controller, 'captureDesign');
    vi.unstubAllGlobals();
  }
});

it.each([undefined, '12345'])(
  'reopens a captured scenario with seed %s even when the save has no scene',
  async (seed) => {
    mockPublishedBuild();
    const scenario = 'combat/goblin-cave';
    const save = { saveSchemaVersion: 1, data: { position: [4, 9], goblinHealth: 2 } };
    const design = { rev: 0, buildId: 'build', doc: { schemaVersion: 1, globals: {}, entities: {} } };
    const writeText = vi.fn<(link: string) => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } });
    Object.assign(host.controller, { captureSave: vi.fn(async () => save), captureDesign: () => design });
    editorApi.createPlaySnapshot.mockResolvedValue({ id: 'snap_2', gameId: 'game', buildId: 'build' });
    editorApi.getPlaySnapshot.mockResolvedValue({ id: 'snap_2', buildId: 'build', save });
    try {
      const capture = renderGame(
        `/g/game?mode=play&slice=1&scenario=${encodeURIComponent(scenario)}${seed ? `&seed=${seed}` : ''}`,
      );
      await readyPlayFrame(undefined, false, [], true, false, 'published');
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(screen.getAllByRole('button', { name: 'Share this moment' })[0]!);
      await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
      expect(editorApi.createPlaySnapshot).toHaveBeenCalledWith('game', expect.objectContaining({ save }));
      capture.unmount();
      host.mountGameFrame.mockClear();

      const link = new URL(writeText.mock.calls[0]![0]);
      renderGame(`${link.pathname}${link.search}`);
      await readyPlayFrame();
      const frame = host.mountGameFrame.mock.lastCall?.[0];
      expect(frame?.params).toEqual(seed ? { scenario, seed } : { scenario });
      if (!seed) expect(frame).not.toHaveProperty('replay');
      await expect(frame?.startupRestore?.({ saves: false })).resolves.toEqual(save);
      expect(editorApi.getPlaySnapshot).toHaveBeenCalledWith('game', 'snap_2');
      expect(editorApi.getOptionalSaves).not.toHaveBeenCalled();
      expect(editorApi.putSave).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(host.controller, 'captureSave');
      Reflect.deleteProperty(host.controller, 'captureDesign');
      vi.unstubAllGlobals();
    }
  },
);

it('omits the moment sharing action for binary save builds', async () => {
  mockPublishedBuild();
  editorApi.getOptionalSaves.mockResolvedValueOnce({ available: true, value: { slots: [] } });
  renderGame();
  await readyPlayFrame(
    undefined,
    true,
    [],
    true,
    {
      importedSave: {
        upstream: 'upstream',
        engine: 'engine',
        game: 'game',
        mods: [],
        shim: 'shim',
        format: 'format',
        namespace: 'main',
      },
    },
    'published',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  expect(screen.queryByRole('button', { name: 'Share this moment' })).not.toBeInTheDocument();
});

it('restores imported saves on a fresh play frame when entering from the editor', async () => {
  editorApi.getOptionalSaves.mockResolvedValue({ available: true, value: { slots: [] } });
  renderGame('/g/game?mode=edit');
  await readyPlayFrame(undefined, true, [], false, {
    importedSave: {
      upstream: 'upstream',
      engine: 'engine',
      game: 'game',
      mods: [],
      shim: 'shim',
      format: 'format',
      namespace: 'main',
    },
  });
  const editorMounts = host.mountGameFrame.mock.calls.length;
  expect(host.mountGameFrame.mock.calls.at(-1)?.[0]).not.toHaveProperty('startupRestore');

  // The editor opens with Edit pressed: the first Play resumes the preview, the second opens Play.
  fireEvent.click(screen.getByRole('button', { name: /^Play$/ }));
  fireEvent.click(screen.getByRole('button', { name: /^Play$/ }));

  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(editorMounts + 1));
  expect(host.mountGameFrame.mock.calls.at(-1)?.[0]).toHaveProperty('startupRestore', expect.any(Function));
  expect(host.controller.onSaveWrite).not.toHaveBeenCalled();
});

/** Open the editor, receive a saved change of the design there, then press Play for the editor's own run and to leave. */
async function editAndLeave(entry: string, saves: boolean) {
  editorApi.getOptionalSaves.mockResolvedValue({ available: true, value: { slots: [] } });
  const stream = { addEventListener: vi.fn(), removeEventListener: vi.fn(), close: vi.fn() };
  editorApi.openTransactionStream.mockReturnValue(stream);
  renderGame(entry);
  await readyPlayFrame(undefined, saves, [], false);
  if (!entry.includes('mode=edit')) {
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Menu' })).getByRole('button', { name: 'Edit' }));
  }
  await waitFor(() => expect(stream.addEventListener).toHaveBeenCalledWith('tx', expect.any(Function)));
  const change = {
    ...{ id: 'tx_5', gameId: 'game', branchId: 'main', rev: 5, baseRev: 4, leaseToken: 3, actor: 'owner' },
    ...{ kind: 'manual', label: 'Speed', baseBuildId: 'build', commands: [], inverse: [] },
    patches: [{ op: 'add', path: ['globals', 'speed'], value: 9 }],
    createdAt: '2026-12-22T12:00:00.000Z',
  };
  const receive = stream.addEventListener.mock.calls.find(([kind]) => kind === 'tx')![1] as (event: unknown) => void;
  act(() => receive({ data: JSON.stringify(change) }));
  const before = {
    mounts: host.mountGameFrame.mock.calls.length,
    writers: host.controller.onSaveWrite.mock.calls.length,
  };
  fireEvent.click(screen.getByRole('button', { name: /^Play$/ }));
  expect(host.mountGameFrame).toHaveBeenCalledTimes(before.mounts);
  fireEvent.click(screen.getByRole('button', { name: /^Play$/ }));
  await waitFor(() => expect(screen.getByTestId('location-search')).not.toHaveTextContent('mode=edit'));
  return before;
}

it.each([
  ['by its link', '/g/game?mode=edit'],
  ['from the running game', '/g/game'],
])('starts afresh with the player’s save and the new design after an editor opened %s', async (_, entry) => {
  const { mounts, writers } = await editAndLeave(entry, true);
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts + 1));
  expect(host.mountGameFrame.mock.lastCall?.[0]).toMatchObject({
    startupRestore: expect.any(Function),
    design: { rev: 5, doc: { globals: { speed: 9 } } },
  });
  // Nothing from the editor's own run was offered to the player's saves.
  expect(host.controller.onSaveWrite).toHaveBeenCalledTimes(writers);
});

it('plays a scene test in the editor’s frame, without the player’s save', async () => {
  mapEditor.real = true;
  const doc = {
    schemaVersion: 1,
    game: 'game',
    scene: 'room',
    packAdapter: 'models-3d',
    layers: {},
    objects: {},
    hd2d: {},
  };
  editorApi.getEditorScene.mockResolvedValue({ doc, rev: 2, author: 'owner', sprites: {} });
  renderGame('/g/game?mode=edit&scene=room&rev=2');
  await readyPlayFrame(undefined, true, [], false, true);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Play' })));
  await waitFor(() => expect(screen.getByTestId('location-search')).toHaveTextContent('mode=play'));
  expect(screen.getByTestId('location-search')).toHaveTextContent('scene=room');
  expect(host.mountGameFrame).toHaveBeenCalledOnce();
});

it('changes nothing for a player without a conflict', async () => {
  session.userId = 'other';
  editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'owner', canEdit: false });
  const slot = {
    userId: 'other',
    gameId: 'game',
    slotId: 'auto',
    kind: 'auto',
    headRevision: 3,
    status: 'ok',
  } as const;
  editorApi.getOptionalSaves.mockResolvedValue({ available: true, value: { slots: [slot] } });
  renderGame('/g/game');
  await readyPlayFrame(undefined, true);
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(await screen.findByRole('button', { name: 'More' }));
  expect(await screen.findByRole('dialog', { name: 'More' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Saves' })).toBeNull();
  expect(host.mountGameFrame).toHaveBeenCalledOnce();
  expect(host.mountGameFrame.mock.lastCall?.[0]).toMatchObject({ design: { rev: 4 } });
});

it('goes on without a new start after the editor when the game keeps no saves', async () => {
  const { mounts } = await editAndLeave('/g/game', false);
  await act(async () => {});
  expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts);
});

it('forgets the progress this tab remembered once the player loads another save', async () => {
  const away = 'ogm.away.player.["owner","game"]';
  const save = (coins: number) => ({ saveSchemaVersion: 1, data: { coins } });
  const cloud = {
    userId: 'owner',
    gameId: 'game',
    slotId: 'auto',
    kind: 'auto',
    headRevision: 1,
    status: 'ok',
  } as const;
  sessionStorage.setItem(away, JSON.stringify({ buildId: 'build', userId: 'owner', branch: 'main', save: save(12) }));
  playerSave.recovery = {
    ...({} as SaveRecoveryApi),
    snapshot: vi.fn().mockResolvedValue({ cloud, local: [], legacy: [] }),
    read: vi.fn().mockResolvedValue(save(7)),
    confirmCloud: vi.fn().mockResolvedValue(undefined),
  };
  editorApi.getOptionalSaves.mockResolvedValue({ available: true, value: { slots: [cloud] } });
  renderGame('/g/game');
  await readyPlayFrame(undefined, true);
  const mounts = host.mountGameFrame.mock.calls.length;
  fireEvent.click(await screen.findByRole('button', { name: 'More' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Saves' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Load cloud revision 1' }));
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts + 1));
  const restarted = host.mountGameFrame.mock.lastCall?.[0];
  await expect(restarted?.startupRestore?.({ saves: true })).resolves.toEqual(save(7));
  expect(sessionStorage.getItem(away)).toContain('"coins":12');
  await act(async () => restarted?.onStartupRestoreSuccess?.());
  expect(sessionStorage.getItem(away)).toBeNull();
  act(() => window.dispatchEvent(new Event('pagehide')));
  expect(sessionStorage.getItem(away)).not.toContain('"coins":12');
});

// Players lost their best scores (#3982): without its save the game started empty, and its next write replaced the save.
it('restarts with the player’s last save and holds the game until it is back', async () => {
  const save = { saveSchemaVersion: 1, data: { scores: [105, 95] } };
  const slot: SaveSlot = {
    userId: 'owner',
    gameId: 'game',
    slotId: 'auto',
    kind: 'auto',
    headRevision: 61,
    status: 'ok',
  };
  editorApi.getOptionalSaves.mockResolvedValue({ available: true, value: { slots: [slot] } });
  editorApi.getSave.mockResolvedValue(save);
  renderGame('/g/game');
  await readyPlayFrame(undefined, true);
  expect(host.mountGameFrame.mock.lastCall?.[0]).not.toHaveProperty('restart');
  const mounts = host.mountGameFrame.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Paused' })).getByRole('button', { name: 'Restart' }));
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts + 1));
  // A frame that is given a startup restore keeps the game paused, and so unable to write, until the save is back.
  const restarted = host.mountGameFrame.mock.lastCall?.[0];
  expect(restarted).toMatchObject({ restart: true, startupRestore: expect.any(Function) });
  await expect(restarted?.startupRestore?.({ saves: true })).resolves.toEqual(save);
  expect(restarted?.resumeAfterStartup?.()).toBe(true);
  expect(editorApi.putSave).not.toHaveBeenCalled();
});

it('loads a selected imported revision on a fresh held frame before confirming it', async () => {
  mockPublishedBuild();
  const importedSave = {
    upstream: 'upstream',
    engine: 'engine',
    game: 'game',
    mods: [],
    shim: 'shim',
    format: 'format',
    namespace: 'main',
  };
  const selected = {
    saveSchemaVersion: 3,
    data: await packImportedSave({
      saveSchemaVersion: 3,
      compatibility: importedSave,
      files: [{ path: 'progress.bin', bytes: new Uint8Array([1, 2, 3]) }],
    }),
  };
  const cloud: SaveSlot = {
    userId: 'owner',
    gameId: 'game',
    slotId: 'auto',
    kind: 'auto',
    headRevision: 4,
    status: 'ok',
  };
  const recovery = {
    snapshot: vi.fn().mockResolvedValue({ cloud, local: [], legacy: [] }),
    read: vi.fn().mockResolvedValue(selected),
    confirmCloud: vi.fn().mockResolvedValue(undefined),
    confirmLocal: vi.fn(),
    exportCopy: vi.fn(),
    discard: vi.fn(),
    inspectFile: vi.fn(),
    importCopy: vi.fn(),
    attributeLegacy: vi.fn(),
  };
  playerSave.recovery = recovery;
  editorApi.getOptionalSaves.mockResolvedValue({ available: true, value: { slots: [cloud] } });

  renderGame('/g/game?mode=play');
  await readyPlayFrame(undefined, true, [], true, { importedSave }, 'published');
  const previousMounts = host.mountGameFrame.mock.calls.length;
  const ordinaryStarts = playerSave.resetRecoverySession.mock.calls.length;
  expect(ordinaryStarts).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Saves' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Load cloud revision 4' }));

  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(previousMounts + 1));
  const replacement = host.mountGameFrame.mock.lastCall?.[0];
  await expect(replacement?.startupRestore?.({ saves: true, saveSchema: 3, importedSave })).resolves.toEqual(selected);
  expect(recovery.read).toHaveBeenCalledWith({ kind: 'cloud', revision: 4 });
  expect(recovery.confirmCloud).not.toHaveBeenCalled();
  expect(replacement?.resumeAfterStartup?.()).toBe(false);
  await act(async () => replacement?.onStartupRestoreSuccess?.());
  expect(recovery.confirmCloud).toHaveBeenCalledWith(selected, 4);
  expect(replacement?.resumeAfterStartup?.()).toBe(true);
  expect(playerSave.resetRecoverySession).toHaveBeenCalledTimes(ordinaryStarts);
  expect(screen.queryByRole('group', { name: 'Menu' })).not.toBeInTheDocument();
  expect(editorApi.putSave).not.toHaveBeenCalled();
});

it("loads a production moment's files as any published build", async () => {
  session.capability = 'player';
  editorApi.getBuildDesign.mockResolvedValue({
    rev: 0,
    buildId: 'build',
    doc: { schemaVersion: 1, globals: {}, entities: {} },
    snapshotPublic: true,
    loadsAsPublished: true,
  });
  renderGame('/g/game?build=build&snapshot=snap_3');
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  const options = host.mountGameFrame.mock.lastCall?.[0];
  expect(options).toMatchObject({ build: 'published', buildId: 'build' });
  /* With a snapshot id the host would ask the studio's games host for files, which production has none of. */
  expect(options).not.toHaveProperty('snapshotId');
  expect(options?.startupRestore).toBeDefined();
});
