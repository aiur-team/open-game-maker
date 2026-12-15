import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { JsLoopStageConfigV1 } from '../stage.js';

export const sourceDir = fileURLToPath(new URL('./source/', import.meta.url));
export const originalFiles = ['index.html', 'game.js', 'screen.css', 'NOTICE.md'];

export const signalStorage = {
  keys: ['signal.setting', 'signal.best', 'signal.loadout'],
  saveSchemaVersion: 1,
  compatibility: {
    upstream: 'signal-drift-fixture',
    engine: 'javascript',
    game: 'signal-drift',
    mods: [],
    shim: 'jsloop-v1',
    format: 'signal-setting-v1',
    namespace: 'signal-drift-fixture',
  },
};

export async function signalDrift(outputDir: string, from = sourceDir, withStorage = false, files = originalFiles) {
  const pins = await Promise.all(
    files.map(async (path) => ({
      path,
      sha256: createHash('sha256')
        .update(await readFile(join(from, path)))
        .digest('hex'),
    })),
  );
  // This original local fixture has no upstream Git repository. Its synthetic revision fingerprint covers its sources.
  const revision = createHash('sha1').update(JSON.stringify(pins)).digest('hex');
  const config = {
    sourceDir: from,
    outputDir,
    game: 'game.js',
    runtime: {
      version: 1,
      sourceRevision: revision,
      entry: 'jsloop.game.js',
      ...(withStorage ? { storage: signalStorage } : {}),
      viewport: { width: 480, height: 270, canvases: ['game', 'hud'] },
      bindings: [
        { action: 'launch', code: 'Space', key: ' ' },
        { action: 'left', code: 'ArrowLeft', key: 'ArrowLeft' },
        { action: 'right', code: 'ArrowRight', key: 'ArrowRight' },
      ],
    },
    manifest: {
      id: 'signal-drift',
      sdk: '*',
      title: 'Signal Drift',
      inputs: { actions: {} },
      presentation: { orientation: 'any', minLogical: { w: 480, h: 270 }, fit: 'fixed' },
      view: 'topdown',
      dimension: '2d',
      capabilities: [],
      palette: { categories: [], items: [] },
      tools: [],
      gizmos: {},
      saves: false,
      overrides: { aliases: {}, retired: [] },
    },
    assets: ['screen.css'],
    notices: ['NOTICE.md'],
    transforms: [
      {
        path: 'game.js',
        expect: {
          now: 2,
          requestAnimationFrame: 2,
          setTimeout: 1,
          setInterval: 1,
          addKeyListener: 2,
          getGamepads: 1,
          audioContext: 1,
          audioDestination: 1,
          audioResume: 1,
          afterDraw: 1,
          nativePause: 1,
          storage: 2,
        },
        audioReceivers: ['ctx'],
        draw: 'draw',
        nativePause: 'nativePause(event)',
      },
    ],
  } satisfies JsLoopStageConfigV1;
  return { config, pins: { upstreamVersion: revision, inputs: pins } };
}
