import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it, onTestFinished, vi } from 'vitest';

import { ensureSocialImage, makeDisplayImages } from '../../src/builds/display-images.js';

vi.mock('sharp', async (original) => {
  const actual = (await original<{ default: typeof sharp }>()).default;
  return { default: Object.assign(vi.fn(actual), actual) };
});

// #3900: every publish encoded the same pictures again, and each link preview of an older build did too.
it('encodes a picture once for every build that holds it, and never crosses pictures over', async () => {
  const root = await mkdtemp(join(tmpdir(), 'display-once-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const build = async (game: string, background: string) => {
    const folder = join(root, game, 'build');
    await mkdir(join(folder, 'media'), { recursive: true });
    await sharp({ create: { width: 400, height: 200, channels: 3, background } })
      .png()
      .toFile(join(folder, 'media', 'thumbnail.png'));
    return folder;
  };
  const first = await build('first', '#ff0000');
  const again = await build('again', '#ff0000');
  const other = await build('other', '#0000ff');
  const encoder = vi.mocked(sharp);
  /* One call only reads the size; every other call is a conversion. */
  const conversions = async (work: () => Promise<unknown>) => {
    const before = encoder.mock.calls.length;
    await work();
    return encoder.mock.calls.length - before;
  };

  let images: Awaited<ReturnType<typeof makeDisplayImages>> = {};
  expect(await conversions(async () => (images = await makeDisplayImages({ kept: first })))).toBe(8);
  let repeated: typeof images = {};
  expect(await conversions(async () => (repeated = await makeDisplayImages({ kept: again })))).toBe(1);
  expect(repeated).toEqual(images);
  // The copies are written into the second build, so it never depends on the first or on the kept pictures.
  await rm(join(root, '.made-pictures'), { recursive: true });
  await rm(first, { recursive: true });
  const { path } = repeated['media/thumbnail.png']!.sources.png[0]!;
  expect((await readFile(join(again, path))).length).toBeGreaterThan(0);
  expect(await conversions(() => makeDisplayImages({ kept: other }))).toBe(8);
  expect((await makeDisplayImages({ kept: other }))['media/thumbnail.png']!.sources.png[0]!.path).not.toBe(path);

  // A build from before link previews: its picture is made once however often it is asked for.
  expect(await conversions(() => ensureSocialImage(other, root))).toBe(0);
});
