import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { commandMedia, encodeMedia, InvalidAudioError, MediaStager, stageTextPaths } from './media.js';

it('keeps visual evidence when a text-linked audio file is invalid', () => {
  const invalid: string[] = [];
  const items = stageTextPaths(
    '/review/bad.mp3 /review/good.png',
    (path) => {
      if (path.endsWith('.mp3')) throw new InvalidAudioError('bad audio');
      return { kind: 'img', src: path };
    },
    (path) => invalid.push(path),
  );
  expect(items).toEqual([{ kind: 'img', src: '/review/good.png' }]);
  expect(invalid).toEqual(['/review/bad.mp3']);
  expect(() =>
    stageTextPaths(
      '/review/a.mp3',
      () => {
        throw new Error('ffmpeg unavailable');
      },
      () => {},
    ),
  ).toThrow('ffmpeg unavailable');
});

it('does not classify an encoder executable failure as invalid audio', () => {
  let caught: unknown;
  try {
    encodeMedia('/unused.wav', '/unused.mp3', 'audio', '/bin/false');
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(Error);
  expect(caught).not.toBeInstanceOf(InvalidAudioError);
});

it('stages permitted attachments and rejects paths outside the configured roots', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'review-media-'));
  try {
    const root = join(tmp, 'assets');
    mkdirSync(root);
    const image = join(root, 'image.png');
    const outside = join(tmp, 'private.png');
    writeFileSync(image, 'image');
    writeFileSync(`${image}.meta.json`, JSON.stringify({ model: 'model-a', cost_usd: 0.25, ai_generated: true }));
    writeFileSync(outside, 'private');
    symlinkSync(outside, join(root, 'link.png'));
    const stager = new MediaStager(join(tmp, 'out'), [root], (source, output) => copyFileSync(source, output));
    const staged = commandMedia([{ locator: { kind: 'path', value: image } }], new Map(), stager)[0];
    expect(staged?.src).toMatch(/^m\/.+\.jpg$/);
    expect(staged?.meta).toEqual({ model: 'model-a', cost: '$0.25', ai: true });
    expect(stager.stage(outside)).toBeUndefined();
    expect(stager.stage(join(root, 'link.png'))).toBeUndefined();
    const missing = join(root, 'deleted.png');
    const legacy = join(root, 'legacy');
    mkdirSync(legacy);
    writeFileSync(
      join(legacy, `${createHash('sha1').update(missing).digest('hex').slice(0, 10)}-deleted.jpg`),
      'snapshot',
    );
    const withLegacy = new MediaStager(
      join(tmp, 'out'),
      [root],
      (source, output) => copyFileSync(source, output),
      legacy,
    );
    expect(withLegacy.stage(missing)?.kind).toBe('img');
    writeFileSync(join(legacy, 'retained.jpg'), 'retained snapshot');
    withLegacy.restoreLegacy('m/retained.jpg');
    expect(readFileSync(join(tmp, 'out/m/retained.jpg'), 'utf8')).toBe('retained snapshot');
    symlinkSync(outside, join(legacy, 'escape.jpg'));
    expect(() => withLegacy.restoreLegacy('m/escape.jpg')).toThrow();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

it('validates MP3 input through the audio encoder before staging it', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'review-audio-'));
  try {
    const source = join(tmp, 'bad.mp3');
    writeFileSync(source, 'not audio');
    const stager = new MediaStager(join(tmp, 'out'), [tmp], (_source, _output, kind) => {
      expect(kind).toBe('audio');
      throw new Error('audio decode failed');
    });
    expect(() => stager.stage(source)).toThrow('audio decode failed');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

it.skipIf(spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0)(
  'rejects malformed MP3 with ffmpeg (requires ffmpeg)',
  () => {
    const tmp = mkdtempSync(join(tmpdir(), 'review-invalid-audio-'));
    try {
      const source = join(tmp, 'invalid.mp3');
      writeFileSync(source, 'not an mp3');
      const stager = new MediaStager(join(tmp, 'out'), [tmp]);
      expect(() => stager.stage(source)).toThrow(InvalidAudioError);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  },
);

it.skipIf(spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0)(
  'classifies a video without an audio stream as invalid audio (requires ffmpeg)',
  () => {
    expect(() =>
      encodeMedia(resolve('../../prototypes/hd2d-lighting/sprite-lighting.mp4'), '/unused.mp3', 'audio'),
    ).toThrow(InvalidAudioError);
  },
);

it.skipIf(spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0)(
  'rejects audio with no samples (requires ffmpeg)',
  () => {
    const root = mkdtempSync(join(tmpdir(), 'review-empty-audio-'));
    try {
      const path = join(root, 'empty.wav');
      writeFileSync(
        path,
        Buffer.from('524946462400000057415645666d74201000000001000100401f0000803e0000020010006461746100000000', 'hex'),
      );
      expect(() => new MediaStager(join(root, 'out'), [root]).stage(path)).toThrow(InvalidAudioError);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
