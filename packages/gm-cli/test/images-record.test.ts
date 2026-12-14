import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';
import { gm, tempDir } from './helpers.js';

it('records a workspace composite against its image generation record', async () => {
  const root = tempDir('gm-image-provenance-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(join(root, 'review'), { recursive: true });
  writeFileSync(join(root, 'review/source.png'), 'source image');
  writeFileSync(join(root, 'review/composite.png'), 'composite image');
  writeFileSync(
    join(root, 'review/source.json'),
    JSON.stringify({ kind: 'image', out: 'review', file: 'source.png', refs: [], prompt: 'source art' }),
  );

  const result = await gm(['images', 'record', 'review/composite.png', '--from', 'review/source.json'], { cwd: root });

  expect(result.code).toBe(0);
  expect(JSON.parse(readFileSync(join(root, 'review/composite.png.provenance.json'), 'utf8'))).toMatchObject({
    source_record: 'review/source.json',
    record_sha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
    source_image_sha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
    image_sha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
  });
});

it('re-records provenance after the composite changes', async () => {
  const root = tempDir('gm-image-provenance-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(join(root, 'review'), { recursive: true });
  writeFileSync(join(root, 'review/source.png'), 'source image');
  writeFileSync(join(root, 'review/composite.png'), 'composite image');
  writeFileSync(
    join(root, 'review/source.json'),
    JSON.stringify({ kind: 'image', out: 'review', file: 'source.png', refs: [], prompt: 'source art' }),
  );
  const args = ['images', 'record', 'review/composite.png', '--from', 'review/source.json'];
  expect((await gm(args, { cwd: root })).code).toBe(0);
  const first = readFileSync(join(root, 'review/composite.png.provenance.json'), 'utf8');
  writeFileSync(join(root, 'review/composite.png'), 'edited composite');

  expect((await gm(args, { cwd: root })).code).toBe(0);
  expect(readFileSync(join(root, 'review/composite.png.provenance.json'), 'utf8')).not.toBe(first);
});

it('rejects an image record that does not identify generated source art', async () => {
  const root = tempDir('gm-image-provenance-invalid-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(join(root, 'review'), { recursive: true });
  writeFileSync(join(root, 'review/composite.png'), 'composite image');
  writeFileSync(join(root, 'review/source.json'), JSON.stringify({ kind: 'look', refs: [] }));

  const result = await gm(['images', 'record', 'review/composite.png', '--from', 'review/source.json'], { cwd: root });

  expect(result.code).not.toBe(0);
  expect(result.err.join(' ')).toContain('not an image-generation record');
});
