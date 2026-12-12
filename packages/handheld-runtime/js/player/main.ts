import { captureNative } from '../host/native.js';
import { createPlayer } from './app.js';
import { createPlayerInput } from './input.js';
import { runtimeVersion } from './library-check.js';
import { createPlayerRenderer } from './render.js';
import { createPlayerServices } from './services.js';
import { openSettings } from './settings.js';
import type { OgmFs, OgmSys } from './update.js';

const host = captureNative();
const native = host.native as typeof host.native & {
  fs: OgmFs & { readBytes(path: string, offset: number, limit: number): ArrayBuffer | null };
  sys: OgmSys & {
    net(): { up: boolean; present: boolean; ip: string | null };
    firmware(): { name: string; version: string | null };
  };
  core: { decodePlayerImage(png: ArrayBuffer, targetSize?: 16 | 32): ImageBitmap };
};
const root = native.sys.env('OGM_ROOT')?.replace(/\/+$/, '');
const run = native.sys.env('OGM_RUN')?.replace(/\/+$/, '');
if (!root || !run) throw new Error('Mini Player requires its card and session directories');

const input = createPlayerInput(
  native.input.drain,
  () => host.gamepads()[0],
  native.input.setPadMask,
  /^OGM Player \(([^)]+)\)$/.exec(host.gamepads()[0]?.id ?? '')?.[1] ?? null,
);
const running = native.sys.env('OGM_RUNTIME')?.split('/').filter(Boolean).at(-1);
const version = running && runtimeVersion.test(running) ? running : native.version;
const logoSize = native.canvas.width <= 376 ? 16 : 32;
const preferences = openSettings(native.fs, root);
const services = createPlayerServices({
  fs: native.fs,
  sys: native.sys,
  device: host.platform(root),
  runRoot: run,
  settings: preferences.settings,
  runtimeVersion: version,
});
const player = createPlayer({
  fs: native.fs,
  root,
  run,
  version,
  services,
  preferences,
  now: host.clock,
  network: native.sys.net,
  battery: native.sys.battery,
  firmware: native.sys.firmware,
  confirm: input.confirm,
  icon: (game) => {
    for (const file of new Set(['media/icon-32.png', game.iconPath ?? 'media/icon.png', 'media/icon.png'])) {
      try {
        const path = `${game.directory}/${file}`;
        const stat = native.fs.stat(path);
        if (!stat || stat.isDir || stat.size > 1024 * 1024) continue;
        const bytes = native.fs.readBytes(path, 0, 1024 * 1024 + 1);
        if (bytes && bytes.byteLength <= 1024 * 1024) return native.core.decodePlayerImage(bytes, logoSize);
      } catch {
        // Reuse the regular export icon if the compact member is missing or unreadable.
      }
    }
    return undefined;
  },
  render: createPlayerRenderer(native.canvas, native.registerBitmapFont, (png) => native.core.decodePlayerImage(png)),
  exit: (code) => native.sys.exit(code),
  log: (message) => console.log(message),
});

void player.start();
native.core.setTargetFps?.(30);
function tick() {
  const pressed = input.poll(host.clock(), preferences.settings.confirmButton);
  if (pressed) player.press(pressed);
  player.tick();
  host.scheduleFrame(tick);
}
host.scheduleFrame(tick);
