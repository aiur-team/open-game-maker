// @vitest-environment node
import { createHash } from 'node:crypto';
import type { ExportResponse } from '@ogm/contracts/handheld';
import { afterEach, expect, it, vi } from 'vitest';

import exportResponse from '../../../packages/contracts/fixtures/handheld/export-response.json';
import type { CardFile } from '../src/features/export/card-files';
import { canWriteCard, hasCardFolder, pickCard, sniffFirmware, writeCard } from '../src/features/export/SdWriter';
import { fakeFsaInitScript } from './support/fake-fsa';

const exp = exportResponse as ExportResponse;
const manifestPath = 'OGM/.ogm-sd.json';
const game = 'OGM/games/dot-chase';
const currentGame = `${game}/current`;
const currentRuntime = 'OGM/runtime/current';
const previousRuntime = 'OGM/runtime/previous';
const gameJs = `${game}/${exp.buildId}/game.js`;
const config = 'App/OGM/config.json';
const launch = 'App/OGM/launch.sh';

const payload = {
  [config]: '{"name":"OGM"}',
  [launch]: '#!/bin/sh\n',
  [gameJs]: 'game.start();',
  [`OGM/runtime/${exp.playerVersion}/run.sh`]: '#!/bin/sh\n',
  [currentGame]: `${exp.buildId}\n`,
  [currentRuntime]: `${exp.playerVersion}\n`,
};

function installedRuntime(version: string) {
  const folder = `OGM/runtime/${version}`;
  return {
    [`${folder}/run.sh`]: '#!/bin/sh\n',
    [`${folder}/bin/ogmrt`]: 'runtime executable',
    [`${folder}/js/player.js`]: 'player script',
    [`${folder}/js/host.js`]: 'host script',
  };
}

function manifest(tree: Record<string, string>) {
  const files = Object.fromEntries(
    Object.entries(tree).map(([path, text]) => [
      path,
      { sha256: createHash('sha256').update(text).digest('hex'), size: Buffer.byteLength(text) },
    ]),
  );
  return JSON.stringify({ v: 1, fw: exp.firmware, files });
}

function exportFiles(tree: Record<string, string>) {
  const files = new Map(Object.entries({ ...tree, [manifestPath]: manifest(tree) }));
  return vi.fn(async (path: string) => {
    if (!files.has(path)) throw new Error(`Unexpected export file: ${path}`);
    return new Blob([files.get(path)!]);
  });
}

async function card(initial: Record<string, string>) {
  vi.stubGlobal('window', { isSecureContext: true });
  fakeFsaInitScript(initial);
  return { ...window.__fsa, root: await pickCard() };
}

afterEach(() => vi.unstubAllGlobals());

it('picks a card in read-write mode and identifies firmware by marker order', async () => {
  vi.stubGlobal('window', { isSecureContext: true });
  expect(canWriteCard()).toBe(false);
  const { root, pickerCalls } = await card({ '.allium/.keep': '', '.tmp_update/onionVersion': '4.5' });
  expect(canWriteCard()).toBe(true);
  expect(pickerCalls.map(({ options }) => options)).toEqual([{ id: 'ogm-sd', mode: 'readwrite' }]);
  expect(await sniffFirmware(root)).toBe('allium');
  expect(await hasCardFolder(root)).toBe(false);
  expect(await sniffFirmware((await card({ '.allium': '' })).root)).toBe('allium');
});

it('commits payloads before the launch pointers and stamp, then makes a repeat write a no-op', async () => {
  const { root, writes, tree } = await card({ 'spruce/.keep': '' });
  const fetchFile = exportFiles(payload);
  const onProgress = vi.fn<(fraction: number) => void>();

  const first = await writeCard(root, exp, { fetchFile, onProgress });

  expect(first.written).toBe(4);
  expect(writes.slice(0, 4)).toEqual(Object.keys(payload).slice(0, 4));
  expect(writes.slice(4, -1).sort()).toEqual([currentGame, currentRuntime].sort());
  expect(writes.at(-1)).toBe(manifestPath);
  expect(JSON.parse(tree.get(manifestPath)!)).toEqual(JSON.parse(manifest(payload)));
  expect(onProgress).toHaveBeenLastCalledWith(1);
  expect(onProgress.mock.calls.every(([fraction]) => fraction >= 0 && fraction <= 1)).toBe(true);

  writes.length = 0;
  fetchFile.mockClear();
  const second = await writeCard(root, exp, { fetchFile });

  expect(second.written).toBe(0);
  expect(writes).toEqual([]);
  expect(fetchFile).not.toHaveBeenCalledWith(gameJs);
});

it.each(['OGM game', 'ROM'])('keeps the first game in the inventory while writing a second %s', async (kind) => {
  const { root, writes, tree } = await card({});
  const otherGame = 'OGM/games/another-game';
  const otherPayload = Object.fromEntries(
    Object.entries(payload).map(([path, contents]) => [path.replace(`${game}/`, `${otherGame}/`), contents]),
  );
  const firstExport = exportFiles(payload);

  await writeCard(root, exp, { fetchFile: firstExport });
  const secondExport = kind === 'OGM game' ? otherPayload : { 'Roms/GBA/Another Game.gba': 'ROM' };
  await writeCard(root, exp, { fetchFile: exportFiles(secondExport) });
  expect(JSON.parse(tree.get(manifestPath)!).files).toHaveProperty([gameJs]);

  writes.length = 0;
  firstExport.mockClear();
  await expect(writeCard(root, exp, { fetchFile: firstExport })).resolves.toMatchObject({ updated: false });
  expect(firstExport.mock.calls).toEqual([[manifestPath]]);
  expect(writes).toEqual([]);
});

it.each([
  { scenario: 'same-size content changes in the target', target: 'game.close();', onCard: payload[gameJs] },
  { scenario: 'the installed file is shorter than the inventory', target: payload[gameJs], onCard: 'game' },
])('rewrites only the changed payload when $scenario', async ({ target, onCard }) => {
  const { root, tree, writes } = await card({
    ...payload,
    [gameJs]: onCard,
    [manifestPath]: manifest(payload),
  });
  const result = await writeCard(root, exp, { fetchFile: exportFiles({ ...payload, [gameJs]: target }) });

  expect(result.written).toBe(1);
  expect(writes[0]).toBe(gameJs);
  expect(writes.at(-1)).toBe(manifestPath);
  expect(writes.every((path) => [gameJs, currentGame, currentRuntime, manifestPath].includes(path))).toBe(true);
  expect(tree.get(gameJs)).toBe(target);
});

it('aborts the failed stream and leaves the old pointers and inventory when the write is interrupted', async () => {
  const oldFiles = { ...payload, [config]: 'old config', [launch]: '#!/bin/sh\n# old launcher\n' };
  const oldManifest = manifest(oldFiles);
  const { root, tree, writes, aborts } = await card({ ...oldFiles, [manifestPath]: oldManifest });
  const fetchFile = exportFiles(payload);
  window.__fsa.failClosePath = launch;

  await expect(writeCard(root, exp, { fetchFile })).rejects.toMatchObject({ name: 'UnknownError' });

  expect(aborts).toEqual([launch]);
  expect(writes).toEqual([config]);
  expect(tree.get(launch)).toBe(oldFiles[launch]);
  expect(tree.get(currentGame)).toBe(oldFiles[currentGame]);
  expect(tree.get(manifestPath)).toBe(oldManifest);

  window.__fsa.failClosePath = undefined;
  writes.length = 0;
  const retry = await writeCard(root, exp, { fetchFile });

  expect(retry.written).toBe(2);
  expect(writes.slice(0, 2)).toEqual([config, launch]);
  expect(writes.at(-1)).toBe(manifestPath);
});

it('checks the downloaded contents before touching a card file', async () => {
  const { root, tree, writes } = await card({ [config]: 'prior contents' });
  const fetchFile = exportFiles(payload);
  const load = fetchFile.getMockImplementation()!;
  fetchFile.mockImplementation((path) =>
    path === config ? Promise.resolve(new Blob(['x'.repeat(payload[config].length)])) : load(path),
  );

  await expect(writeCard(root, exp, { fetchFile })).rejects.toThrow(/verification/iu);

  expect(writes).toEqual([]);
  expect(tree.get(config)).toBe('prior contents');
  expect(tree.has(currentGame)).toBe(false);
  expect(tree.has(manifestPath)).toBe(false);
});

it('keeps the previous builds for rollback and leaves other games and user files alone', async () => {
  const past = 'build_01JF8Z6Q3W5Y7A9C1E3G5J7K8X';
  const older = 'build_01JF8Z6Q3W5Y7A9C1E3G5J7K7X';
  const previousGameJs = `${game}/${past}/game.js`;
  const olderGameJs = `${game}/${older}/game.js`;
  const unrelated = `OGM/games/another-game/${older}/game.js`;
  const oldRuntime = 'OGM/runtime/0.3.0/run.sh';
  const olderRuntime = 'OGM/runtime/0.2.0/run.sh';
  const stagedRuntime = 'OGM/runtime/99.0.0/.ok';
  const installed = {
    [currentGame]: `${past}\n`,
    [`${game}/${past}/ogmpak.json`]: '{}',
    [`${game}/${past}/game.json`]: '{}',
    [previousGameJs]: 'previous',
    [currentRuntime]: '0.3.0\n',
    ...installedRuntime('0.3.0'),
  };
  const { root, tree, writes } = await card({
    ...installed,
    [manifestPath]: manifest(installed),
    [olderGameJs]: 'older',
    [olderRuntime]: 'older',
    [stagedRuntime]: '{}',
    [unrelated]: 'different game',
    [`${game}/my-notes/readme.txt`]: 'notes',
  });

  const result = await writeCard(root, exp, { fetchFile: exportFiles(payload) });

  expect(result.pruned).toBe(2);
  expect(tree.get(previousGameJs)).toBe('previous');
  expect(tree.get(`${game}/previous`)?.trim()).toBe(past);
  expect(writes.indexOf(`${game}/previous`)).toBeLessThan(writes.indexOf(currentGame));
  expect(tree.get(oldRuntime)).toBe('#!/bin/sh\n');
  expect(tree.get(previousRuntime)?.trim()).toBe('0.3.0');
  expect(tree.has(olderGameJs)).toBe(false);
  expect(tree.has(olderRuntime)).toBe(false);
  expect(tree.has(stagedRuntime)).toBe(true);
  expect(tree.has(unrelated)).toBe(true);
  expect(tree.get(`${game}/my-notes/readme.txt`)).toBe('notes');
  expect(writes.indexOf(previousRuntime)).toBeLessThan(writes.indexOf(currentRuntime));
  expect(writes.at(-1)).toBe(manifestPath);
});

it.each(['missing', 'empty'])('keeps working rollbacks when current launch payloads are %s', async (failure) => {
  const incomplete = 'build_01JF8Z6Q3W5Y7A9C1E3G5J7K8X';
  const fallback = 'build_01JF8Z6Q3W5Y7A9C1E3G5J7K7X';
  const previous = `${game}/previous`;
  const fallbackEntry = `${game}/${fallback}/game.js`;
  const fallbackRuntime = 'OGM/runtime/0.2.0/bin/ogmrt';
  const incompleteEntry = `${game}/${incomplete}/game.js`;
  const incompleteRuntime = 'OGM/runtime/0.3.0/bin/ogmrt';
  const currentRuntimeFiles = installedRuntime('0.3.0');
  delete currentRuntimeFiles[incompleteRuntime];
  const { root, tree, writes } = await card({
    [currentGame]: `${incomplete}\n`,
    [`${game}/${incomplete}/ogmpak.json`]: '{}',
    [`${game}/${incomplete}/game.json`]: '{}',
    [previous]: `${fallback}\n`,
    [`${game}/${fallback}/ogmpak.json`]: '{}',
    [`${game}/${fallback}/game.json`]: '{}',
    [fallbackEntry]: 'working game',
    [currentRuntime]: '0.3.0\n',
    ...currentRuntimeFiles,
    ...(failure === 'empty' ? { [incompleteEntry]: '', [incompleteRuntime]: '' } : {}),
    [previousRuntime]: '0.2.0\n',
    ...installedRuntime('0.2.0'),
  });

  await expect(writeCard(root, exp, { fetchFile: exportFiles(payload) })).resolves.toMatchObject({ pruned: 2 });
  expect(writes).not.toContain(previous);
  expect(writes).not.toContain(previousRuntime);
  expect(tree.get(previous)).toBe(`${fallback}\n`);
  expect(tree.get(previousRuntime)).toBe('0.2.0\n');
  expect(tree.has(fallbackEntry)).toBe(true);
  expect(tree.has(fallbackRuntime)).toBe(true);
});

it('retains the real rollback build when interrupted after the game pointer switches', async () => {
  const past = 'build_01JF8Z6Q3W5Y7A9C1E3G5J7K8X';
  const older = 'build_01JF8Z6Q3W5Y7A9C1E3G5J7K7X';
  const pastJs = `${game}/${past}/game.js`;
  const olderJs = `${game}/${older}/game.js`;
  const previous = `${game}/previous`;
  const fromWifi = {
    [currentGame]: `${past}\n`,
    [previous]: `${older}\n`,
    [`${game}/${past}/ogmpak.json`]: '{}',
    [`${game}/${past}/game.json`]: '{}',
    [`${game}/${older}/ogmpak.json`]: '{}',
    [`${game}/${older}/game.json`]: '{}',
    [pastJs]: 'current',
    [olderJs]: 'Wi-Fi rollback',
  };
  const stamp = manifest({ [currentGame]: `${older}\n`, [olderJs]: 'last stamped build' });
  const { root, tree } = await card({ ...fromWifi, [manifestPath]: stamp });
  const fetchFile = exportFiles(payload);
  window.__fsa.failClosePath = manifestPath;

  await expect(writeCard(root, exp, { fetchFile })).rejects.toMatchObject({ name: 'UnknownError' });
  expect(tree.get(currentGame)?.trim()).toBe(exp.buildId);
  expect(tree.get(previous)?.trim()).toBe(past);
  expect(tree.get(manifestPath)).toBe(stamp);

  window.__fsa.failClosePath = undefined;
  await writeCard(root, exp, { fetchFile });
  expect(tree.get(previous)?.trim()).toBe(past);
  expect(tree.has(pastJs)).toBe(true);
  expect(tree.has(olderJs)).toBe(false);
});

it('retries failed cleanup after commit without rewriting any files', async () => {
  const past = 'build_01JF8Z6Q3W5Y7A9C1E3G5J7K8X';
  const older = `${game}/build_01JF8Z6Q3W5Y7A9C1E3G5J7K7X`;
  const { root, tree, writes } = await card({
    [currentGame]: `${past}\n`,
    [`${game}/${past}/ogmpak.json`]: '{}',
    [`${game}/${past}/game.json`]: '{}',
    [`${game}/${past}/game.js`]: 'previous',
    [`${older}/game.js`]: 'obsolete',
  });
  const fetchFile = exportFiles(payload);
  window.__fsa.failRemovePath = older;

  await expect(writeCard(root, exp, { fetchFile })).resolves.toMatchObject({ updated: true, pruneFailed: true });
  expect(writes.at(-1)).toBe(manifestPath);
  expect(tree.has(`${older}/game.js`)).toBe(true);

  window.__fsa.failRemovePath = undefined;
  writes.length = 0;
  await expect(writeCard(root, exp, { fetchFile })).resolves.toMatchObject({ updated: false, pruned: 1 });
  expect(writes).toEqual([]);
  expect(tree.has(`${older}/game.js`)).toBe(false);
});

it('writes the ROM while preserving an existing save', async () => {
  const savePath = 'Saves/saves/arqGBA/House of Loki.srm';
  const romPath = 'Roms/GBA/House of Loki.gba';
  const { root, tree, writes } = await card({ [savePath]: 'my save' });
  const fetchFile = exportFiles({ [romPath]: 'ROM', [savePath]: 'blank save' });

  expect((await writeCard(root, exp, { fetchFile })).written).toBe(1);

  expect(writes).toEqual([romPath, manifestPath]);
  expect(fetchFile).not.toHaveBeenCalledWith(savePath);
  expect(tree.get(savePath)).toBe('my save');
});

it('leaves a linked card unchanged when the export has a fresh pairing claim', async () => {
  const pairPath = 'OGM/pair.json';
  const credentialPath = 'OGM/data/credential.json';
  const { root, tree, reads, writes } = await card({
    ...payload,
    [manifestPath]: manifest({ ...payload, [pairPath]: 'consumed claim' }),
    [credentialPath]: 'linked device credential',
  });
  const fetchFile = exportFiles({ ...payload, [pairPath]: 'new claim' });

  const result = await writeCard(root, exp, {
    fetchFile,
    importDeviceFolder: vi.fn().mockResolvedValue(undefined),
  });

  expect(result).toMatchObject({ written: 0, updated: false });
  expect(writes).toEqual([]);
  expect(tree.has(pairPath)).toBe(false);
  expect(reads).not.toContain(credentialPath);
  expect(fetchFile).not.toHaveBeenCalledWith(pairPath);
});

it('passes public game data to the score importer without reading the private key', async () => {
  const devicePath = 'data/device.json';
  const scorePath = 'data/g_1/scores.jsonl';
  const secretPath = 'OGM/data/device.key';
  const oversize = 'OGM/data/g_2/scores.jsonl';
  const { root, reads, writes } = await card({
    ...payload,
    [manifestPath]: manifest(payload),
    [`OGM/${devicePath}`]: '{}',
    [`OGM/${scorePath}`]: '{}\n',
    [secretPath]: 'private device key',
    [oversize]: 'x'.repeat(8 * 1024 * 1024 + 1),
  });
  const importDeviceFolder = vi.fn<(files: CardFile[]) => Promise<{ newScores: number }>>().mockResolvedValue({
    newScores: 3,
  });
  const result = await writeCard(root, exp, { fetchFile: exportFiles(payload), importDeviceFolder });

  expect(result.imported).toEqual({ newScores: 3 });
  expect(importDeviceFolder).toHaveBeenCalledOnce();
  expect(importDeviceFolder.mock.calls[0]![0].map(({ path }) => path.replace(/^OGM\//u, '')).sort()).toEqual([
    devicePath,
    scorePath,
  ]);
  expect(reads).not.toContain(secretPath);
  expect(writes).toEqual([]);
});

it('keeps the committed card update when the score service rejects its import', async () => {
  const { root, tree, writes } = await card({
    'OGM/data/device.json': '{}',
    'OGM/data/g_1/scores.jsonl': '{}\n',
  });
  const importDeviceFolder = vi.fn().mockRejectedValue(new Error('Score service unavailable'));
  const fetchFile = exportFiles(payload);

  const result = await writeCard(root, exp, { fetchFile, importDeviceFolder });

  expect(result).toMatchObject({ written: 4, updated: true, importFailed: true });
  expect(importDeviceFolder).toHaveBeenCalledOnce();
  expect(writes.at(-1)).toBe(manifestPath);
  expect(tree.get(currentGame)).toBe(payload[currentGame]);
  expect(tree.get(gameJs)).toBe(payload[gameJs]);
});
