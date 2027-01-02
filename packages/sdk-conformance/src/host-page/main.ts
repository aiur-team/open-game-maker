import { createGameFrame } from '@gm/host';
import type { GameManifest, SaveData, TargetRef } from '@ogm/contracts/game';
import type { Insets } from '@ogm/contracts/input';

import type { ConfApi } from './api.js';

/** Host messages a page fires at most this often; the bridge drops above 120/s. */
const SCAN_BATCH = 50;
const SCAN_PAUSE_MS = 500;

const params = new URLSearchParams(location.search);
const build = params.get('build') === 'published' ? 'published' : 'test';
const errors: string[] = [];
const saves: SaveData<unknown>[] = [];
const applied: { rev: number; result: string }[] = [];
const picked: TargetRef[][] = [];
const placements: { ok: boolean; reason?: string }[] = [];
let manifest: GameManifest | null = null;
let failure: string | null = null;

const frame = createGameFrame({
  container: document.querySelector<HTMLElement>('#game')!,
  gamesOrigin: params.get('game')!,
  gameId: 'conf',
  buildId: build,
  build,
  mode: 'test',
  playerIndex: 0,
  ...(params.get('scenario') && { params: { scenario: params.get('scenario')! } }),
  capabilities: (params.get('caps') ?? '').split(',').filter(Boolean),
  role: () => 'owner',
  readyTimeoutMs: 60_000,
  ...(params.get('hold') === '1' ? { startupHold: true } : {}),
  onReady: (ready) => {
    manifest = ready;
  },
  onSaveWrite: (save) => saves.push({ saveSchemaVersion: save.saveSchemaVersion, data: save.data }),
  onError: (error) => {
    errors.push(`${error.code}: ${error.message}`);
    if (!manifest) failure = `${error.code}: ${error.message}`;
  },
});
let back = false;
frame.on('host.back', ({ enabled }) => {
  back = enabled;
});
frame.on('design.applied', ({ rev, result }) => applied.push({ rev, result }));
frame.on('editor.picked', ({ targets }) => picked.push(targets));
frame.on('editor.placement', (placement) => placements.push(placement));

const ANSWER_MS = 10_000;

/** How far one colour channel must move; less is how a renderer rounds. */
const CLEAR_CHANGE = 12;

async function pixelsOf(png: string): Promise<Uint8ClampedArray> {
  const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
}

/** Messages are handled in order, so any answered request means everything sent before it was handled. */
async function barrier(): Promise<void> {
  await frame.request('test.seed', {}).catch(() => undefined);
}

let support: string[] | undefined;
frame.on('ready', ({ editor }) => {
  support = editor;
});

const api: ConfApi = {
  get manifest() {
    return manifest;
  },
  get failure() {
    return failure;
  },
  errors,
  get back() {
    return back;
  },
  saves,
  applied,
  placements,
  get support() {
    return support;
  },
  async ask(type, payload, answer) {
    const before = errors.length;
    const answers: unknown[] = [];
    const stop = frame.on(answer as 'editor.screen', (found) => answers.push(found));
    try {
      frame.send(type as 'lifecycle.pause', payload as never);
      await barrier();
      /* A hook may take its time, such as one that gets the game ready to be edited. */
      const until = performance.now() + ANSWER_MS;
      while (!answers.length && errors.length === before && performance.now() < until)
        await new Promise((resolve) => setTimeout(resolve, 50));
    } finally {
      stop();
    }
    return { answers, errors: errors.slice(before) };
  },
  request: (type, payload) => frame.request(type as 'test.seed', payload as never),
  send: (type, payload) => {
    frame.send(type as 'lifecycle.pause', payload as never);
  },
  async startFrom(save) {
    await frame.bridge.restoreSave(save, { allowLegacyAck: true });
    frame.send('lifecycle.resume', {});
  },
  async suspend() {
    const before = saves.length;
    const started = performance.now();
    await frame.bridge.suspend();
    const elapsedMs = performance.now() - started;
    return { elapsedMs, ...(saves.length > before ? { save: saves.at(-1) } : {}) };
  },
  barrier,
  setViewport(width: number, height: number, safe: Insets) {
    frame.send('viewport', { w: width, h: height, dpr: devicePixelRatio, orientation: 'landscape', safe });
  },
  async scan(n) {
    picked.length = 0;
    const cells: { nx: number; ny: number }[] = [];
    for (let row = 0; row < n; row += 1) {
      for (let col = 0; col < n; col += 1) cells.push({ nx: (col + 0.5) / n, ny: (row + 0.5) / n });
    }
    for (let start = 0; start < cells.length; start += SCAN_BATCH) {
      for (const cell of cells.slice(start, start + SCAN_BATCH)) frame.send('editor.pick', { x: cell.nx, y: cell.ny });
      await new Promise((resolve) => setTimeout(resolve, SCAN_PAUSE_MS));
    }
    await barrier();
    if (picked.length !== cells.length) throw new Error(`editor.pick answered ${picked.length} of ${cells.length}`);
    return cells.flatMap((cell, index) => picked[index]!.map((target) => ({ id: target.id, ...cell })));
  },
  async colours(png) {
    const pixels = await pixelsOf(png);
    const seen = new Set<number>();
    const step = Math.max(1, Math.floor(pixels.length / 4 / 4096));
    for (let pixel = 0; pixel < pixels.length / 4; pixel += step) {
      const offset = pixel * 4;
      seen.add((pixels[offset]! << 16) | (pixels[offset + 1]! << 8) | pixels[offset + 2]!);
    }
    return seen.size;
  },
  async changedPixels(before, after) {
    const [left, right] = [await pixelsOf(before), await pixelsOf(after)];
    let changed = 0;
    for (let at = 0; at < left.length; at += 4) {
      const by = [0, 1, 2].map((channel) => Math.abs(left[at + channel]! - right[at + channel]!));
      if (Math.max(...by) > CLEAR_CHANGE) changed += 1;
    }
    return changed;
  },
};

window.__conf = api;
