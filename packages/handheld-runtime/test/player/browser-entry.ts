import { installMiniRealm } from '../../../sdk/src/mini/shim.js';
import { createPlayer } from '../../js/player/app.js';
import { readJson } from '../../js/player/library.js';
import { createPlayerRenderer } from '../../js/player/render.js';
import { openSettings } from '../../js/player/settings.js';
import type { DeviceProfile } from '@gm/device-sync/device';
import type { OgmFs, UpdateItem } from '../../js/player/update.js';

interface TwinFixture {
  width: number;
  height: number;
  settings: boolean;
  files: Record<string, string>;
  logoUrls: Record<string, string>;
}

export async function draw(fixture: TwinFixture): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = fixture.width / 2;
  canvas.height = fixture.height / 2;
  const output = document.createElement('canvas');
  output.width = fixture.width;
  output.height = fixture.height;
  const outputContext = output.getContext('2d', { alpha: false })!;
  outputContext.imageSmoothingEnabled = false;
  const mini = installMiniRealm(canvas);
  const images = new Map<string, ImageBitmap>();
  for (const [slug, name] of Object.entries(fixture.logoUrls)) images.set(slug, await mini.loadImage(name));
  const backdrop = await mini.loadImage(fixture.width === 640 ? 'backdrop640.png' : 'backdrop752.png');
  const atlas = await mini.loadImage('fredoka.png');
  const brand = await mini.loadImage(fixture.width === 640 ? 'gm-mark640.png' : 'gm-mark752.png');
  const render = createPlayerRenderer(mini.canvas, mini.registerBitmapFont, (png) => {
    const header = new DataView(png);
    if (header.getUint32(16) === backdrop.width && header.getUint32(20) === backdrop.height) return backdrop;
    if (header.getUint32(16) === atlas.width && header.getUint32(20) === atlas.height) return atlas;
    if (header.getUint32(16) === brand.width && header.getUint32(20) === brand.height) return brand;
    throw new Error('Unexpected Player raster asset');
  });
  const files = new Map(Object.entries(fixture.files));
  const fs: OgmFs = {
    readText: (path) => files.get(path) ?? null,
    stat: (path) => (files.has(path) ? { isDir: false, size: files.get(path)!.length } : null),
    list: (path) => [
      ...new Set(
        [...files.keys()]
          .filter((file) => file.startsWith(`${path}/`))
          .map((file) => file.slice(path.length + 1).split('/')[0]!),
      ),
    ],
    writeAtomic: (path, contents) => {
      files.set(path, contents);
    },
    mkdirp: () => {},
    rename: () => {},
    remove: () => {},
    free: () => 0,
    sha256: () => null,
  };

  const root = '/OGM';
  const account = JSON.parse(files.get(`${root}/data/credential.json`)!).displayName as string;
  const profiles = readJson(fs, `${root}/data/profiles.json`) as DeviceProfile[];
  const library = readJson(fs, `${root}/cache/library.json`) as {
    games: {
      slug: string;
      title: string;
      version: string;
      url: string;
      sha256: string;
      sizeBytes: number;
    }[];
  } | null;
  const items: UpdateItem[] = (library?.games ?? []).map((game) => ({
    kind: 'game',
    key: game.slug,
    title: game.title,
    from: null,
    to: game.version,
    url: game.url,
    sha256: game.sha256,
    sizeBytes: game.sizeBytes,
    receivedBytes: game.sizeBytes,
    status: 'staged',
  }));
  Date.now = () => Date.parse(profiles[0]!.createdAt);
  const player = createPlayer({
    fs,
    root,
    run: '/run',
    version: '0.4.0',
    preferences: openSettings(fs, root),
    now: () => 0,
    network: () => ({ up: !fixture.settings, present: true }),
    battery: () => ({ percent: 76 }),
    firmware: () => ({ name: 'stock' }),
    confirm: (setting) => (setting === 'south' ? 'south' : 'east'),
    icon: ({ slug }) => images.get(slug),
    render,
    exit: (status) => {
      throw new Error(`Unexpected Player exit ${status}`);
    },
    log: (message) => {
      throw new Error(message);
    },
    services: {
      updater: {
        state: () => ({ phase: items.length ? 'ready' : 'offline', items, lastCheckedAt: null, account }),
        stagedUpdates: () => ({ games: [] }),
        applyStagedOnStart: async () => ({ restart: false }),
        markHealthy: () => {},
        invalidateCredential: () => {},
        backgroundCheck: async () => {},
        updateAll: async () => ({ restart: false }),
        onChange: () => () => {},
      },
      credential: () => account,
      profiles: () => profiles,
      addProfile: () => {
        throw new Error('Unexpected profile creation');
      },
      renameProfile: () => {},
      removeProfile: () => {},
      poll: () => {},
      sync: async () => ({ status: 'synced', count: 0 }),
    },
  });
  await player.start();
  player.tick();
  if (fixture.settings) {
    player.press('down');
    player.press('down');
    player.press('confirm');
    player.tick();
  }
  outputContext.drawImage(canvas, 0, 0, output.width, output.height);
  return output.toDataURL('image/png').split(',')[1]!;
}
