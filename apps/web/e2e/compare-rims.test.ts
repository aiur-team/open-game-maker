// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { afterAll, beforeAll, expect, test } from 'vitest';

const comparator = fileURLToPath(new URL('../review/glass-controls/compare-rims.mjs', import.meta.url));
const backdrops = ['dark', 'light'];
const kinds = ['button', 'card', 'tinted-card', 'modal', 'pause'];
const names = backdrops.flatMap((backdrop) => kinds.map((kind) => `${backdrop}-${kind}`));
let scratch: string;

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'compare-rims-'));
  const png = (size: number) =>
    sharp({ create: { width: size, height: size, channels: 3, background: '#333' } })
      .png()
      .toBuffer();
  const [oneX, twoX] = await Promise.all([png(2), png(4)]);
  for (const directory of ['references', 'before', 'after']) {
    await mkdir(join(scratch, directory));
    for (const name of names) {
      await writeFile(join(scratch, directory, `${name}.png`), oneX);
      await writeFile(join(scratch, directory, `${name}-2x.png`), twoX);
    }
  }
  const labels = Object.fromEntries(names.map((name) => [name, 'Synthetic sample (proxy)']));
  await writeFile(join(scratch, 'references', 'labels.json'), JSON.stringify(labels));
});

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function manifest(themed: boolean, pauseY = 10) {
  return {
    backdrops: Object.fromEntries(
      backdrops.map((colorScheme) => [
        colorScheme,
        {
          colorScheme,
          mode: themed ? 'theme palette A' : 'flat backdrop',
          backgroundColor: 'rgb(51, 51, 51)',
          backgroundImage: themed ? 'radial-gradient(red, transparent)' : 'none',
        },
      ]),
    ),
    ...(themed && {
      themedClipOrigins: Object.fromEntries(
        names.map((name) => [name, { x: 8, y: name.endsWith('-pause') ? pauseY : 8 }]),
      ),
    }),
  };
}

async function compare(before: object, after: object, outputName: string) {
  await writeFile(join(scratch, 'before', 'manifest.json'), JSON.stringify(before));
  await writeFile(join(scratch, 'after', 'manifest.json'), JSON.stringify(after));
  const output = join(scratch, outputName);
  const result = spawnSync(
    process.execPath,
    [comparator, join(scratch, 'references'), join(scratch, 'before'), join(scratch, 'after'), output],
    { encoding: 'utf8' },
  );
  return { ...result, output };
}

test('rejects a legacy flat baseline paired with a themed capture', async () => {
  const legacy = { 'src/glass-tokens.css': 'a'.repeat(64) };
  const flat = await compare(legacy, manifest(false), 'legacy-flat');
  expect(flat.status, flat.stderr).toBe(0);
  expect(flat.stderr).toContain('Older capture manifest');
  expect(await readdir(flat.output)).toHaveLength(20);

  const themed = await compare(legacy, manifest(true), 'legacy-themed');
  expect(themed.status).toBe(1);
  expect(themed.stderr).toContain('Older capture manifests can only be compared with flat backdrops');
  await expect(readdir(themed.output)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('rejects equal-size themed captures cropped from different parts of the gradient', async () => {
  const before = manifest(true);
  const matched = await compare(before, before, 'aligned');
  expect(matched.status, matched.stderr).toBe(0);
  expect(await readdir(matched.output)).toHaveLength(20);

  const shifted = await compare(before, manifest(true, 14), 'shifted');
  expect(shifted.status).toBe(1);
  expect(shifted.stderr).toContain('Compare the same themed crop origins');
  await expect(readdir(shifted.output)).rejects.toMatchObject({ code: 'ENOENT' });

  const { backdrops } = before;
  const unverified = await compare({ backdrops }, { backdrops }, 'unverified');
  expect(unverified.status).toBe(1);
  expect(unverified.stderr).toContain('Compare the same themed crop origins');
  await expect(readdir(unverified.output)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('rejects themed captures even when both omit the same specimen crop origin', async () => {
  const before = manifest(true);
  const themedClipOrigins = { ...before.themedClipOrigins };
  delete themedClipOrigins['dark-pause'];
  const incomplete = { ...before, themedClipOrigins };

  const result = await compare(incomplete, incomplete, 'missing-origin');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Compare the same themed crop origins');
  await expect(readdir(result.output)).rejects.toMatchObject({ code: 'ENOENT' });
});

test.each([
  { label: 'missing one backdrop', capture: { backdrops: { dark: manifest(false).backdrops.dark } } },
  { label: 'missing all metadata', capture: {} },
])('rejects matching captures $label', async ({ capture }) => {
  const result = await compare(capture, capture, 'incomplete-manifest');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Incomplete capture manifest');
  await expect(readdir(result.output)).rejects.toMatchObject({ code: 'ENOENT' });
});
