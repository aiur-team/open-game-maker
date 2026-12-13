import { memoryPlatform } from '@gm/device-sync/device';
import { expect, it } from 'vitest';

import type { Native } from '../js/host/native.js';
import { openPlayerSession } from '../js/host/session.js';

it.each(['{', '[]'])('opens a game with default settings when the Player settings contain %s', async (contents) => {
  const device = memoryPlatform({ random: (count) => new Uint8Array(count).fill(1) });
  const data = `${device.root}/data`;
  device.fs.mkdirp(data);
  device.fs.writeAtomic(`${data}/player-settings.json`, contents);

  const host = {
    native: {
      sys: {
        env: (name: string) => (name === 'OGM_ROOT' ? device.root : name === 'OGM_RUN' ? '/run' : null),
      },
    },
    platform: () => device,
    fetchAsset: async (path: RequestInfo | URL) =>
      path === 'game.json'
        ? Response.json({ gameId: 'g_example', buildId: 'bld_example' })
        : new Response(null, { status: 404 }),
  } as unknown as Native;

  await expect(openPlayerSession(host)).resolves.toMatchObject({ settings: { mute: false, volume: 0.8 } });
});
