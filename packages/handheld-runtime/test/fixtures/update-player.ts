import { createNetClient } from '../../js/player/net.js';
import { createUpdater, type UpdatePlatform } from '../../js/player/update.js';

type PlayerFixture = Pick<UpdatePlatform, 'fs' | 'sys'> & {
  sys: { exit(code: number): void };
};
declare const ogm: PlayerFixture;

const { fs, sys } = ogm;
const root = sys.env('OGM_ROOT')!;
const run = sys.env('OGM_RUN')!;
const runtime = sys.env('OGM_RUNTIME')!;
const version = runtime.slice(runtime.lastIndexOf('/') + 1);
const net = createNetClient(fs, run);
const mode = sys.env('OGM_FLOW_MODE');
const updater = createUpdater(
  {
    fs,
    sys,
    net,
    nowMs: Date.now,
    identity: async () => ({
      deviceId: 'dev_01JF0000000000000000000000',
      publicKey: 'A'.repeat(43),
    }),
  },
  { autoDownload: true, installOnStart: true },
);

let ticks = 0;
const loop = globalThis as typeof globalThis & { tick(): void };
loop.tick = () => {
  if (++ticks % 15 === 0) net.poll();
};

async function main() {
  if ((await updater.applyStagedOnStart()).restart) {
    sys.exit(75);
    return;
  }
  fs.writeAtomic(
    `${run}/first-frame`,
    JSON.stringify({ version, build: fs.readText(`${root}/games/dot-chase/current`)?.trim(), ticks }),
  );
  if (fs.readText(`${root}/runtime/pending`) !== null) {
    await new Promise<void>((resolve) => setTimeout(resolve, 2000));
    await updater.markHealthy();
  }
  if (mode !== 'launch') {
    await updater.backgroundCheck();
    if (mode === 'press' && (await updater.updateAll()).restart) {
      sys.exit(75);
      return;
    }
  }
  fs.writeAtomic(`${run}/flow-state.json`, JSON.stringify(updater.state()));
  sys.exit(0);
}

void main().catch((error: unknown) => {
  console.error(String(error));
  sys.exit(1);
});
