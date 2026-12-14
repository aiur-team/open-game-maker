import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

import { sweepBuilds } from '../../src/builds/publish.js';
import { allowArchive, builtFiles, CHECK_ID, completeRun, ids, SECRET, SHA, TICKET, world } from './fixtures.js';

// The second encoder pass (loading screens) waits on `gate`, standing in for the minutes it takes on a busy host.
const encoder = vi.hoisted(() => ({ gate: null as Promise<void> | null, failBeforeCards: false }));
vi.mock('../../src/builds/display-images.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/builds/display-images.js')>();
  return {
    ...actual,
    makeDisplayImages: async (...args: Parameters<typeof actual.makeDisplayImages>) => {
      if (encoder.failBeforeCards && !args[2]) throw new Error('encoder failed before card art');
      if ((args[2]?.length ?? 0) > 0 && encoder.gate) await encoder.gate;
      return actual.makeDisplayImages(...args);
    },
  };
});

const archiveOf = (dir: string) => execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', dir, '.']);

const handheldSlots = {
  title: { mode: 'per-ratio', variants: { 'handheld-4x3': 'media/handheld-title.png' } },
  loading: { mode: 'per-ratio', variants: { 'handheld-4x3': 'media/shared-loading.png' } },
  logo: { mode: 'per-ratio', variants: { desktop: 'media/shared-loading.png' } },
};

async function publishWithLoadingScreens(withHandheldSlots = false) {
  const { deps, app } = world();
  completeRun(deps);
  const dir = builtFiles();
  mkdirSync(join(dir, 'media'), { recursive: true });
  for (const name of ['thumbnail.png', 'logo.png', 'p.png', 'l.png'])
    await sharp({ create: { width: 400, height: 200, channels: 3, background: '#0a0' } })
      .png()
      .toFile(join(dir, 'media', name));
  if (withHandheldSlots) {
    for (const [name, background] of [
      ['handheld-title.png', '#a00'],
      ['shared-loading.png', '#00a'],
    ] as const) {
      await sharp({ create: { width: 320, height: 240, channels: 3, background } })
        .png()
        .toFile(join(dir, 'media', name));
    }
  }
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  writeFileSync(
    join(dir, 'manifest.json'),
    JSON.stringify({
      ...manifest,
      logo: 'media/logo.png',
      loading: { portrait: 'media/p.png', landscape: 'media/l.png' },
      ...(withHandheldSlots ? { images: handheldSlots } : {}),
    }),
  );
  const archive = archiveOf(dir);
  allowArchive(deps, archive);
  const response = await app.request(`http://127.0.0.1:4000/internal/jobs/by-ticket/${TICKET}/build`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${SECRET}`,
      'x-gm-sha': SHA,
      'x-gm-check-id': CHECK_ID,
      'content-type': 'application/gzip',
    },
    body: archive,
  });
  expect(response.status).toBe(201);
  const { buildId } = (await response.json()) as { buildId: string };
  const sidecar = join(deps.config.gamesRoot, ids.game, buildId, '.ogm-display.json');
  const read = () =>
    JSON.parse(readFileSync(sidecar, 'utf8')) as {
      pending?: true;
      partial?: true;
      images?: Record<string, unknown>;
      slotImages?: unknown;
    };
  return { deps, buildId, read };
}

describe('display variants for a new build', () => {
  // #1312: a fresh build's card served 1.5 MB originals for as long as its loading screens took to encode.
  it('publishes the card art (thumbnail and logo) before the loading screens finish encoding', async () => {
    let release!: () => void;
    encoder.gate = new Promise((resolve) => (release = resolve));
    const { read } = await publishWithLoadingScreens();

    const early = await vi.waitFor(
      () => {
        const metadata = read();
        expect(metadata.partial).toBe(true);
        return metadata;
      },
      { timeout: 30_000 },
    );
    expect(Object.keys(early.images ?? {}).sort()).toEqual(['media/logo.png', 'media/thumbnail.png']);

    release();
    const done = await vi.waitFor(
      () => {
        const metadata = read();
        expect(metadata.partial).toBeUndefined();
        return metadata;
      },
      { timeout: 30_000 },
    );
    expect(Object.keys(done.images ?? {}).sort()).toEqual([
      'media/l.png',
      'media/logo.png',
      'media/p.png',
      'media/thumbnail.png',
    ]);
  });

  it('finishes a build whose loading screens failed after its card art was published', async () => {
    encoder.gate = Promise.reject(new Error('encoder crashed'));
    encoder.gate.catch(() => undefined);
    const { deps, buildId, read } = await publishWithLoadingScreens();
    const marker = join(deps.config.gamesRoot, '.display-pending', buildId);
    await vi.waitFor(
      () => expect(deps.lines).toContainEqual(expect.objectContaining({ event: 'build_display_images_failed' })),
      {
        timeout: 30_000,
      },
    );
    expect(read().partial).toBe(true);
    expect(existsSync(marker)).toBe(true);

    encoder.gate = null;
    await sweepBuilds(deps, 60_000);
    const done = await vi.waitFor(
      () => {
        const metadata = read();
        expect(metadata.partial).toBeUndefined();
        return metadata;
      },
      { timeout: 30_000 },
    );
    expect(Object.keys(done.images ?? {})).toContain('media/p.png');
    await vi.waitFor(() => expect(existsSync(marker)).toBe(false));
  });

  it('preserves handheld slots through a pending retry and only encodes web variants', async () => {
    encoder.failBeforeCards = true;
    const { deps, read } = await publishWithLoadingScreens(true);
    try {
      await vi.waitFor(() =>
        expect(deps.lines).toContainEqual(expect.objectContaining({ event: 'build_display_images_failed' })),
      );
      expect(read().pending).toBe(true);
    } finally {
      encoder.failBeforeCards = false;
    }
    await sweepBuilds(deps, 60_000);

    const done = await vi.waitFor(
      () => {
        const metadata = read();
        expect(metadata.pending).toBeUndefined();
        expect(metadata.partial).toBeUndefined();
        return metadata;
      },
      { timeout: 30_000 },
    );
    expect(done.slotImages).toEqual(handheldSlots);
    expect(Object.keys(done.images ?? {})).not.toContain('media/handheld-title.png');
    expect(Object.keys(done.images ?? {})).toContain('media/shared-loading.png');
  });
});
