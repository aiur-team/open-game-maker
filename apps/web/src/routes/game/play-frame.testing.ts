import { act, waitFor } from '@testing-library/react';
import { expect } from 'vitest';

type ReadyState = { bridgeState: 'ready'; dropped: number; sceneLoading: boolean; manifest: unknown };
type FrameHost = {
  mountGameFrame: { mock: { calls: Array<[options?: { onState?(state: ReadyState): void }]> } };
  controller: { setSettings: unknown };
};

export async function readyPlayFrame(
  host: FrameHost,
  playMenuButton?: unknown,
  saves = false,
  tools: string[] = [],
  waitForSettings = true,
  sceneOrExternal: boolean | { capabilities?: string[]; importedSave?: unknown; net?: unknown } = false,
  expectedBuild?: 'draft' | 'published',
) {
  const sceneLoading = typeof sceneOrExternal === 'boolean' ? sceneOrExternal : false;
  const { capabilities = [], importedSave, net } = typeof sceneOrExternal === 'object' ? sceneOrExternal : {};
  await waitFor(() => {
    if (expectedBuild)
      expect(host.mountGameFrame).toHaveBeenLastCalledWith(expect.objectContaining({ build: expectedBuild }));
    else expect(host.mountGameFrame).toHaveBeenCalled();
  });
  /* Authenticated frames need no grant round trip, so let a release lookup that switches draft to published land. */
  await act(async () => {});
  act(() => {
    host.mountGameFrame.mock.calls.at(-1)?.[0]?.onState?.({
      bridgeState: 'ready',
      dropped: 0,
      sceneLoading,
      manifest: {
        id: 'cellar',
        sdk: '^1',
        title: 'Goblin Cellar',
        playMenuButton,
        inputs: { actions: {} },
        presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
        view: 'main',
        dimension: '2d',
        capabilities,
        palette: { categories: [], items: [] },
        tools,
        gizmos: {},
        saves,
        importedSave,
        net,
        overrides: { aliases: {}, retired: [] },
      },
    });
  });
  if (waitForSettings) await waitFor(() => expect(host.controller.setSettings).toHaveBeenCalled());
}
