import { devicePath } from '../src/platform.js';
import { memoryPlatform, type DevicePlatform } from '../src/device.js';
import { DeviceStore } from '../src/store.js';

export function makeMemory(): DevicePlatform {
  let byte = 0;
  return memoryPlatform({
    random: (length) => Uint8Array.from({ length }, () => ++byte & 255),
    now: () => new Date('2026-12-12T12:00:00Z'),
  });
}

export function makeStore(platform = makeMemory()) {
  const store = DeviceStore.open(platform, undefined, 'ogm-miyoo/0.3.0');
  const [profile] = store.profiles();
  const scope = { gameId: 'g-device-test', profileId: profile!.profileId, build: 'build-1', release: 'release-1' };
  const game = devicePath(platform.root, 'data', scope.gameId);
  const scorePath = devicePath(game, 'scores.jsonl');
  const savePath = devicePath(game, 'saves', scope.profileId, 'auto.json');
  return { store, platform, scope, scorePath, savePath };
}
