import { DeviceStore, memoryPlatform } from '@gm/device-sync/device';
import { expect, it, vi } from 'vitest';

import { createPlayerServices } from '../js/player/services.js';

const run = '/run';
const net = `${run}/net`;
const api = 'https://api.example.com/api/v1';

function fixture(online = true, appOrigin?: string) {
  let seed = 0;
  const device = memoryPlatform({
    random: (count) => new Uint8Array(count).fill(++seed),
    now: () => new Date('2026-12-12T18:00:00Z'),
  });
  const fs = {
    ...device.fs,
    stat(path: string) {
      const value = device.fs.readText(path);
      return value === null ? null : { size: value.length, isDir: false };
    },
    free: () => 1024 ** 3,
    sha256: () => null,
  };
  fs.mkdirp(`${device.root}/data`);
  if (appOrigin) fs.writeAtomic(`${device.root}/app-origin`, `${appOrigin}\n`);
  const services = createPlayerServices({
    fs,
    sys: {
      env: (name) => (name === 'OGM_ROOT' ? device.root : name === 'OGM_RUN' ? run : null),
      net: () => ({ up: online }),
      battery: () => null,
    },
    device,
    runRoot: run,
    settings: { installOnStart: true, autoDownload: true },
  });

  const requests = () => fs.list(net).filter((name) => name.endsWith('.req'));
  return {
    device,
    fs,
    services,
    requests,
    pair() {
      const store = DeviceStore.open(device);
      const deviceToken = `ogd1.${store.identity.deviceId}.${'A'.repeat(43)}`;
      fs.writeAtomic(
        `${device.root}/data/credential.json`,
        JSON.stringify({ deviceToken, userId: 'player', displayName: 'Mia', apiBase: api }),
      );
      return { store, deviceToken };
    },
    async reply(op: string, route: string, response: unknown, status = 200) {
      await vi.waitFor(() => expect(requests()).toHaveLength(1));
      const request = `${net}/${requests()[0]}`;
      const fields = Object.fromEntries(
        fs
          .readText(request)!
          .trim()
          .split('\n')
          .map((line) => {
            const separator = line.indexOf('=');
            return [line.slice(0, separator), line.slice(separator + 1)];
          }),
      );
      expect(fields).toMatchObject({ op, url: `${api}${route}`, auth: '1', apiBase: 'https://api.example.com' });
      const body = JSON.stringify(response);
      fs.writeAtomic(fields.out!, body);
      fs.writeAtomic(request.replace(/\.req$/, '.res'), `status=done\nhttp=${status}\ncurl=0\nbytes=${body.length}\n`);
      fs.remove(request);
      services.poll();
      return fields;
    },
  };
}

it('skips sync requests until the Player is paired and online', async () => {
  const { services, pair, requests } = fixture(false);
  expect(services.credential()).toBeNull();
  await expect(services.sync()).resolves.toEqual({ status: 'unpaired' });
  pair();
  expect(services.credential()).toBe('Mia');
  await expect(services.sync()).resolves.toEqual({ status: 'offline' });
  expect(requests()).toEqual([]);
});

it('uses the configured web app for save QR claims while offline', () => {
  const { services, pair, requests } = fixture(false, 'https://app.example.com/');
  expect(services.saveClaimUrl()).toBeNull();
  pair();
  expect(services.saveClaimUrl()).toBe('https://app.example.com/connect/save-claim');
  expect(requests()).toEqual([]);

  const invalid = fixture(false, 'https://app.example.com/another-path');
  invalid.pair();
  expect(invalid.services.saveClaimUrl()).toBeNull();
});

it('uses the launcher transport and advances the real sync cursor before a retry', async () => {
  const { pair, services, fs, reply } = fixture();
  const { store, deviceToken } = pair();
  const [profile] = store.profiles();
  const scores = [10, 20, 30].map((value) =>
    store.appendScore({
      gameId: 'dot-chase',
      build: 'bld_example',
      profileId: profile!.profileId,
      board: 'main',
      value,
    }),
  );

  const sync = services.sync();
  expect(services.sync()).toBe(sync);
  expect(fs.readText(`${net}/auth.hdr`)).toBe(`Authorization: Bearer ${deviceToken}\n`);
  expect(fs.readText(`${net}/auth.origin`)).toBe('https://api.example.com\n');
  const payload = JSON.parse(fs.readText(`${net}/sync-body.json`)!) as { records: unknown[] };
  expect(payload.records).toEqual(scores);
  await reply('post', '/devices/me/sync', {
    results: scores.map(({ id }) => ({ id, status: 'accepted' })),
    syncedThrough: scores.at(-1)!.seq,
  });
  await reply('get', '/devices/me/state?games=dot-chase', { games: [], profiles: [] });
  await expect(sync).resolves.toEqual({ status: 'synced', count: 3 });
  expect(fs.list(net)).toEqual(['auth.hdr', 'auth.origin']);

  const secondSync = services.sync();
  await reply('get', '/devices/me/state?games=dot-chase', { games: [], profiles: [] });
  await expect(secondSync).resolves.toEqual({ status: 'synced', count: 0 });
});

it('preserves profile IDs across renames and keeps a profile available for Play', () => {
  const { services } = fixture();
  const [first] = services.profiles();
  const second = services.addProfile('Mia');
  services.renameProfile(second.profileId, '  Dad  ');
  expect(services.profiles()).toEqual([first, { ...second, name: 'Dad' }]);
  services.removeProfile(second.profileId);
  expect(() => services.removeProfile(first!.profileId)).toThrow('at least one profile');
  expect(services.profiles()).toEqual([first]);
});

it('clears a revoked account when the sync endpoint returns 401', async () => {
  const { pair, services, fs, device, reply } = fixture();
  pair();
  const result = services.sync();
  await reply('get', '/devices/me/state?games=', {}, 401);
  await expect(result).resolves.toEqual({ status: 'unpaired' });
  expect(services.credential()).toBeNull();
  expect(services.updater.state().phase).toBe('unpaired');
  expect(fs.readText(`${device.root}/data/credential.json`)).toBeNull();
  expect(fs.readText(`${net}/auth.hdr`)).toBeNull();
});
