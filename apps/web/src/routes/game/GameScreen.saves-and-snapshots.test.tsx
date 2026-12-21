import { QueryClient } from '@tanstack/react-query';
import { packImportedSave, type SaveSlot } from '@ogm/contracts/browser';
import { editorApi, host, renderGame, readyPlayFrame, mockPublishedBuild, playerSave } from './GameScreen.test.fixture';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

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
