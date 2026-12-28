import { hash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

import type { ShimStagePinsV1 } from '../../shim-core/stage.js';
import { isLocalPath, stageOverlapsSource, type EmscriptenPrebuiltConfigV1 } from '../config.js';
import { emscriptenArtifactDigest, emscriptenStage } from '../stage.js';
import { buildLoveArchive } from './archive.js';
import { loveRuntimeHashes, type LoveConfigV1 } from './config.js';
import { lovePatches } from './patches.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const sha256 = (bytes: Uint8Array) => hash('sha256', bytes, 'hex');

async function bootFiles(identity: string): Promise<Record<string, string>> {
  const [conf, main, guards, design, online, triangulate, volumes] = await Promise.all([
    readFile(join(here, 'ogm-boot/conf.lua'), 'utf8'),
    readFile(join(here, 'ogm-boot/main.lua'), 'utf8'),
    readFile(join(here, 'ogm-boot/guards.lua'), 'utf8'),
    readFile(join(here, 'ogm-boot/design.lua'), 'utf8'),
    readFile(join(here, 'ogm-boot/online.lua'), 'utf8'),
    readFile(join(here, 'ogm-boot/triangulate.lua'), 'utf8'),
    readFile(join(here, 'ogm-boot/volumes.lua'), 'utf8'),
  ]);
  return {
    'conf.lua': conf.replace('__OGM_IDENTITY__', JSON.stringify(identity)),
    'main.lua': main,
    'ogm-boot/guards.lua': guards,
    'ogm-boot/design.lua': design,
    'ogm-boot/online.lua': online,
    'ogm-boot/triangulate.lua': triangulate,
    'ogm-boot/volumes.lua': volumes,
  };
}

function validate(config: LoveConfigV1): void {
  if (
    config.saveCompatibility !== undefined &&
    (typeof config.saveCompatibility !== 'string' ||
      config.saveCompatibility.length < 1 ||
      config.saveCompatibility.length > 200)
  )
    throw new Error('Invalid LÖVE save compatibility');
  if (
    config.version !== 1 ||
    !/^[a-f0-9]{40}$/u.test(config.sourceRevision) ||
    !/^[a-zA-Z0-9_-]{1,64}$/u.test(config.identity) ||
    ![config.gameDir, config.publicDir, config.mount].every(isLocalPath)
  )
    throw new Error('Invalid LÖVE configuration');
  if (stageOverlapsSource({ sourceDir: config.gameDir, publicDir: config.publicDir }, config.mount))
    throw new Error('LÖVE game and stage output must be separate');
}

/** Stage the original game, pinned core runtime and generated boot layer without changing the game directory. */
export async function stageLove(
  config: LoveConfigV1,
  pins: ShimStagePinsV1,
): Promise<{
  config: EmscriptenPrebuiltConfigV1;
  upstreamVersion: string;
  outputs: readonly { path: string; sha256: string }[];
}> {
  validate(config);
  const root = await realpath(process.cwd());
  const archive = await buildLoveArchive(
    root,
    config.gameDir,
    config.sourceRevision,
    pins,
    await bootFiles(config.identity),
  );
  const runtimeFiles = await Promise.all(
    Object.entries(loveRuntimeHashes).map(async ([name, expected]) => {
      const stored = await readFile(join(here, 'vendor', name === 'love.js' ? 'love.js.gz' : name));
      const bytes = name === 'love.js' ? gunzipSync(stored, { maxOutputLength: 16 * 1024 * 1024 }) : stored;
      if (sha256(bytes) !== expected) throw new Error(`LÖVE core runtime digest differs: ${name}`);
      return { path: name, bytes, sha256: expected };
    }),
  );
  const inputs = [...runtimeFiles, { path: 'game.love', bytes: archive, sha256: sha256(archive) }];
  const entries = inputs.map(({ path, sha256: digest }) => ({ path, sha256: digest }));
  const directory = await mkdtemp(join(root, '.love-input-'));
  try {
    for (const { path, bytes } of inputs) await writeFile(join(directory, path), bytes);
    const sourceDir = basename(directory);
    const saveRoot = `/home/web_user/love/${config.identity}`;
    const runtime: EmscriptenPrebuiltConfigV1 = {
      version: 1,
      sourceRevision: config.sourceRevision,
      artifactSha256: emscriptenArtifactDigest(entries),
      mount: config.mount,
      stage: { sourceDir, publicDir: config.publicDir },
      canvasId: config.canvasId,
      viewport: config.viewport,
      audio: 'openal',
      args: ['/game.love'],
      input: Object.fromEntries(
        Object.entries(config.keys).map(([action, keys]) => [
          action,
          'up' in keys ? { kind: 'stick', ...keys } : { kind: 'key', ...keys },
        ]),
      ),
      ...(config.saveFiles.length
        ? {
            save: {
              saveSchemaVersion: 1,
              compatibility: {
                upstream: config.saveCompatibility ?? config.identity,
                engine: 'love-11.5',
                game: config.identity,
                mods: [],
                shim: 'emscripten-v1',
                format: 'love-files-v1',
                namespace: config.identity,
              },
              memfs: { root: saveRoot, files: config.saveFiles },
            },
          }
        : {}),
      runtime: {
        kind: 'prebuilt',
        glue: 'love.js',
        wasm: 'love.wasm',
        factoryGlobal: 'Love',
        patches: lovePatches,
        pause: 'pauseMainLoop',
        saveRoot,
        payloads: [{ path: '/game.love', file: 'game.love' }],
      },
    };
    const result = await emscriptenStage.stage(runtime, {
      upstreamVersion: config.sourceRevision,
      inputs: entries.map(({ path, sha256: digest }) => ({ path: `${sourceDir}/${path}`, sha256: digest })),
    });
    return { ...result, config: { ...runtime, stage: { ...runtime.stage, sourceDir: config.gameDir } } };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export { loveRuntimeHashes, loveRuntimeRevision, type LoveConfigV1 } from './config.js';
