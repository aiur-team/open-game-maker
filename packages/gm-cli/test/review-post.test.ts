import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, watch, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';
import { gm, tempDir } from './helpers.js';

it('refuses an unreadable review clip before upload', async () => {
  const root = tempDir('gm-review-clip-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  const file = join(root, 'round.json');
  writeFileSync(join(root, 'clip.mp4'), 'not a video');
  writeFileSync(
    file,
    JSON.stringify({
      id: 'd9428888-122b-4b0e-b1c8-9f7900000003',
      track: 'gameplay',
      phase: 'prototype',
      category: 'gameplay',
      ticket: '42',
      sha: 'a'.repeat(40),
      question: 'How does it play?',
      media: [
        { kind: 'clip', ref: 'file:clip.mp4', hasAudio: false },
        { kind: 'build', ref: 'live', scenario: 'yard', notes: ['movement checked'] },
      ],
    }),
  );
  const result = await gm(['review', 'post', file], { cwd: root });
  expect(result.err.join(' ')).toContain('review clip failed validation');
}, 120_000);

it.skipIf(
  spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0 ||
    spawnSync('ffprobe', ['-version'], { stdio: 'ignore' }).status !== 0,
)(
  'rejects flat video and accepts motion for upload (requires ffmpeg)',
  async () => {
    const root = tempDir('gm-review-video-');
    execFileSync('git', ['init', '-q'], { cwd: root });
    const file = join(root, 'round.json');
    const clip = join(root, 'clip.mp4');
    writeFileSync(
      file,
      JSON.stringify({
        id: 'd9428888-122b-4b0e-b1c8-9f7900000004',
        track: 'gameplay',
        phase: 'prototype',
        category: 'gameplay',
        ticket: '42',
        sha: 'a'.repeat(40),
        question: 'How does it play?',
        media: [
          { kind: 'clip', ref: 'file:clip.mp4', hasAudio: false },
          { kind: 'build', ref: 'live', scenario: 'yard', notes: ['movement checked'] },
        ],
      }),
    );
    const generate = (source: string, seconds = '2') =>
      execFileSync('ffmpeg', [
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        source,
        '-t',
        seconds,
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        clip,
      ]);
    generate('color=black:s=64x64:r=10');
    expect((await gm(['review', 'post', file], { cwd: root })).err.join(' ')).toContain('mostly flat colour');
    generate('testsrc2=s=64x64:r=10');
    expect((await gm(['review', 'post', file], { cwd: root })).err.join(' ')).not.toContain(
      'review clip failed validation',
    );
    generate('testsrc2=s=64x64:r=10', '21');
    expect((await gm(['review', 'post', file], { cwd: root })).err.join(' ')).toContain('exceeds 20 seconds');
    expect((await gm(['review', 'post', file, '--allow-long-clip'], { cwd: root })).err.join(' ')).not.toContain(
      'review clip failed validation',
    );
  },
  120_000,
);

it('refuses a sound review containing only an audio file', async () => {
  const root = tempDir('gm-review-post-');
  const file = join(root, 'round.json');
  writeFileSync(
    file,
    JSON.stringify({
      id: 'd9428888-122b-4b0e-b1c8-9f7900000001',
      track: 'sound',
      phase: 'concept',
      category: 'sound',
      ticket: '42',
      sha: 'a'.repeat(40),
      media: [{ kind: 'audio', ref: 'cue.wav' }],
    }),
  );
  const result = await gm(['review', 'post', file], { cwd: root });
  expect(result.code).not.toBe(0);
  expect(result.err.join(' ')).toContain('sound requires a capture clip with audio');
});

it('rejects mock audio without an uploadable workspace file', async () => {
  const root = tempDir('gm-review-audio-');
  const file = join(root, 'round.json');
  writeFileSync(
    file,
    JSON.stringify({
      id: 'd9428888-122b-4b0e-b1c8-9f7900000001',
      track: 'sound',
      phase: 'mock',
      category: 'sound',
      ticket: '42',
      sha: 'a'.repeat(40),
      media: [{ kind: 'audio', ref: 'missing.mp3' }],
    }),
  );
  const result = await gm(['review', 'post', file], { cwd: root });
  expect(result.code).not.toBe(0);
  expect(result.err.join(' ')).toContain('review audio must use a workspace file ref');
});

/* Kevin, #1281: a playable review plays its slice in place, so a build item without its scenario is refused. */
it('refuses a playable build that names no scenario', async () => {
  const root = tempDir('gm-review-post-slice-');
  const file = join(root, 'round.json');
  const round = (build: Record<string, string>) =>
    JSON.stringify({
      id: 'd9428888-122b-4b0e-b1c8-9f7900000002',
      track: 'gameplay',
      phase: 'prototype',
      category: 'gameplay',
      ticket: '42',
      sha: 'a'.repeat(40),
      question: 'Does wave 3 feel fair?',
      media: [{ kind: 'build', ref: 'build_1', notes: ['movement checked'], ...build }],
    });
  writeFileSync(file, round({}));
  const unnamed = await gm(['review', 'post', file], { cwd: root });
  expect(unnamed.code).not.toBe(0);
  expect(unnamed.err.join(' ')).toContain('names no scenario');
  writeFileSync(file, round({ scenario: 'wave-3' }));
  const named = await gm(['review', 'post', file], { cwd: root });
  expect(named.err.join(' ')).not.toContain('names no scenario');
});

it('refuses a playable build without playtest notes', async () => {
  const root = tempDir('gm-review-post-notes-');
  const file = join(root, 'round.json');
  writeFileSync(
    file,
    JSON.stringify({
      id: 'd9428888-122b-4b0e-b1c8-9f7900000002',
      track: 'gameplay',
      phase: 'prototype',
      category: 'gameplay',
      ticket: '42',
      sha: 'a'.repeat(40),
      question: 'Does wave 3 feel fair?',
      media: [{ kind: 'build', ref: 'build_1', scenario: 'wave-3' }],
    }),
  );

  const result = await gm(['review', 'post', file], { cwd: root });

  expect(result.code).not.toBe(0);
  expect(result.err.join(' ')).toContain('carries no playtest notes');
});

it('rejects composite provenance when a source image changed', async () => {
  const root = tempDir('gm-review-provenance-stale-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(join(root, 'review'), { recursive: true });
  const sourceImage = Buffer.from('source image');
  const composite = Buffer.from('composite image');
  const sourceRecord = JSON.stringify({ kind: 'image', out: 'review', file: 'source.png' });
  writeFileSync(join(root, 'review/source.png'), sourceImage);
  writeFileSync(join(root, 'review/composite.png'), composite);
  writeFileSync(join(root, 'review/source.json'), sourceRecord);
  writeFileSync(
    join(root, 'review/composite.png.provenance.json'),
    JSON.stringify({
      source_record: 'review/source.json',
      record_sha256: createHash('sha256').update(sourceRecord).digest('hex'),
      source_image_sha256: '0'.repeat(64),
      image_sha256: createHash('sha256').update(composite).digest('hex'),
    }),
  );
  const submission = join(root, 'round.json');
  writeFileSync(
    submission,
    JSON.stringify({
      id: 'd9428888-122b-4b0e-b1c8-9f7900000012',
      track: 'art',
      phase: 'concept',
      category: 'art',
      ticket: '42',
      sha: 'a'.repeat(40),
      question: 'Does this composition read?',
      media: [{ kind: 'still', ref: 'file:review/composite.png' }],
    }),
  );

  const result = await gm(['review', 'post', submission], { cwd: root });

  expect(result.code).toBe(1);
  expect(result.err.join(' ')).toContain('image provenance changed');
});

it('posts a live build reference without uploading a preview', async () => {
  const root = tempDir('gm-review-live-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  const game = join(root, 'games', 'demo');
  const context = join(root, '.gm', 'context');
  const relay = join(root, '.gm', 'preview');
  const review = join(root, 'review');
  mkdirSync(game, { recursive: true });
  mkdirSync(context, { recursive: true });
  mkdirSync(relay, { recursive: true });
  mkdirSync(review, { recursive: true });
  writeFileSync(join(game, 'gm.manifest.json'), '{}');
  writeFileSync(
    join(context, 'preview.json'),
    JSON.stringify({ token: `${Buffer.from(JSON.stringify({ game: 'demo' })).toString('base64url')}.signature` }),
  );
  const sourceImage = Buffer.from('source image');
  const composite = Buffer.from('composite image');
  const sourceRecord = JSON.stringify({ kind: 'image', out: 'review', file: 'source.png', refs: [], prompt: 'art' });
  writeFileSync(join(review, 'source.png'), sourceImage);
  writeFileSync(join(review, 'composite.png'), composite);
  writeFileSync(join(review, 'source.json'), sourceRecord);
  writeFileSync(
    join(review, 'composite.png.provenance.json'),
    JSON.stringify({
      source_record: 'review/source.json',
      record_sha256: createHash('sha256').update(sourceRecord).digest('hex'),
      source_image_sha256: createHash('sha256').update(sourceImage).digest('hex'),
      image_sha256: createHash('sha256').update(composite).digest('hex'),
    }),
  );
  const id = 'd9428888-122b-4b0e-b1c8-9f7900000002';
  const file = join(root, 'round.json');
  writeFileSync(
    file,
    JSON.stringify({
      id,
      track: 'gameplay',
      phase: 'prototype',
      category: 'gameplay',
      ticket: '42',
      sha: 'a'.repeat(40),
      question: 'How does it feel?',
      media: [
        { kind: 'still', ref: 'file:../../review/composite.png' },
        { kind: 'build', ref: 'live', scenario: 'yard', notes: ['movement checked'] },
      ],
    }),
  );
  let handled = false;
  const watcher = watch(relay, (_event, name) => {
    if (handled || !name?.endsWith('.json')) return;
    handled = true;
    const request = JSON.parse(readFileSync(join(relay, name), 'utf8'));
    expect(request.submission.media[1]).toEqual({
      kind: 'build',
      ref: `live-${id}`,
      scenario: 'yard',
      notes: ['movement checked'],
    });
    expect(request.submission.media[0].provenance).toEqual({
      source_record: 'review/source.json',
      record_sha256: createHash('sha256').update(sourceRecord).digest('hex'),
      source_image_sha256: createHash('sha256').update(sourceImage).digest('hex'),
      image_sha256: createHash('sha256').update(composite).digest('hex'),
    });
    writeFileSync(join(relay, name.replace(/\.json$/u, '.response')), JSON.stringify({ state: 'done', id, round: 1 }));
  });
  try {
    expect((await gm(['review', 'post', file], { cwd: game })).code).toBe(0);
  } finally {
    watcher.close();
  }
});

const audioFfmpegAvailable = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
it.skipIf(!audioFfmpegAvailable)('rejects undecodable review audio before upload (requires ffmpeg)', async () => {
  const root = tempDir('gm-review-invalid-audio-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  writeFileSync(join(root, 'bad.mp3'), 'not audio');
  const file = join(root, 'round.json');
  writeFileSync(
    file,
    JSON.stringify({
      id: 'd9428888-122b-4b0e-b1c8-9f7900000001',
      track: 'sound',
      phase: 'mock',
      category: 'sound',
      ticket: '42',
      sha: 'a'.repeat(40),
      media: [{ kind: 'audio', ref: 'file:bad.mp3' }],
    }),
  );
  const result = await gm(['review', 'post', file], { cwd: root });
  expect(result.code).not.toBe(0);
  expect(result.err.join(' ')).toContain('review audio failed validation');
});

it.skipIf(!audioFfmpegAvailable)('rejects a review audio MIME mismatch (requires ffmpeg)', async () => {
  const root = tempDir('gm-review-audio-mime-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=0.1',
    join(root, 'cue.wav'),
  ]);
  writeFileSync(join(root, 'wrong.mp3'), readFileSync(join(root, 'cue.wav')));
  const file = join(root, 'round.json');
  writeFileSync(
    file,
    JSON.stringify({
      id: 'd9428888-122b-4b0e-b1c8-9f7900000001',
      track: 'sound',
      phase: 'mock',
      category: 'sound',
      ticket: '42',
      sha: 'a'.repeat(40),
      media: [{ kind: 'audio', ref: 'file:wrong.mp3' }],
    }),
  );
  const result = await gm(['review', 'post', file], { cwd: root });
  expect(result.code).not.toBe(0);
  expect(result.err.join(' ')).toContain('review audio failed validation');
});

it.skipIf(!audioFfmpegAvailable)('rejects review audio with no samples (requires ffmpeg)', async () => {
  const root = tempDir('gm-review-empty-audio-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  writeFileSync(
    join(root, 'empty.wav'),
    Buffer.from('524946462400000057415645666d74201000000001000100401f0000803e0000020010006461746100000000', 'hex'),
  );
  const file = join(root, 'round.json');
  writeFileSync(
    file,
    JSON.stringify({
      id: 'd9428888-122b-4b0e-b1c8-9f7900000001',
      track: 'sound',
      phase: 'mock',
      category: 'sound',
      ticket: '42',
      sha: 'a'.repeat(40),
      media: [{ kind: 'audio', ref: 'file:empty.wav' }],
    }),
  );
  const result = await gm(['review', 'post', file], { cwd: root });
  expect(result.code).not.toBe(0);
  expect(result.err.join(' ')).toContain('review audio failed validation');
});

for (const { category, phase, kind, filename, mime } of [
  { category: 'art', phase: 'concept', kind: 'still', filename: 'still.png', mime: 'image/png' },
  { category: 'sound', phase: 'mock', kind: 'audio', filename: 'cue.wav', mime: 'audio/wav' },
]) {
  it.skipIf(kind === 'audio' && !audioFfmpegAvailable)(
    `submits ${kind} from a worker using its scoped relay credential (audio requires ffmpeg)`,
    async () => {
      const root = tempDir('gm-review-post-worker-');
      execFileSync('git', ['init', '-q'], { cwd: root });
      const game = join(root, 'games', 'castle-game');
      const context = join(root, '.gm', 'context');
      const relay = join(root, '.gm', 'preview');
      mkdirSync(game, { recursive: true });
      mkdirSync(context, { recursive: true });
      mkdirSync(relay, { recursive: true });
      writeFileSync(join(game, 'gm.manifest.json'), '{}');
      writeFileSync(
        join(context, 'preview.json'),
        JSON.stringify({
          token: `${Buffer.from(JSON.stringify({ game: 'castle-game' })).toString('base64url')}.signature`,
        }),
      );
      const submission = {
        id: 'd9428888-122b-4b0e-b1c8-9f7900000001',
        track: category,
        phase,
        category,
        ticket: '42',
        sha: 'a'.repeat(40),
        media: [{ kind, ref: 'file:' + join(root, filename) }],
      };
      if (kind === 'audio') {
        execFileSync('ffmpeg', [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=0.1',
          join(root, filename),
        ]);
      } else writeFileSync(join(root, filename), 'test image');
      const image = readFileSync(join(root, filename));
      const file = join(root, 'round.json');
      writeFileSync(file, JSON.stringify(submission));
      let handled = false;
      let failRelay = false;
      let captured:
        | { token: string; slug: string; submission: typeof submission; attachments: { index: number; mime: string }[] }
        | undefined;
      let capturedMedia: Buffer | undefined;
      const watcher = watch(relay, (_event, name) => {
        if (handled || !name?.endsWith('.json') || !existsSync(join(relay, name))) return;
        handled = true;
        captured = JSON.parse(readFileSync(join(relay, name), 'utf8')) as typeof captured;
        capturedMedia = readFileSync(join(relay, name.replace(/\.json$/u, '.0.media')));
        writeFileSync(
          join(relay, name.replace(/\.json$/u, '.response')),
          JSON.stringify(
            failRelay
              ? { state: 'failed', error: 'game_mismatch', tokenGame: 'castle-game', requestedGame: 'other' }
              : { state: 'done', id: submission.id, round: 1 },
          ),
        );
      });
      try {
        const result = await gm(['review', 'post', file], { cwd: root });
        expect(result.code).toBe(0);
        expect(captured?.token).toBe(
          `${Buffer.from(JSON.stringify({ game: 'castle-game' })).toString('base64url')}.signature`,
        );
        expect(captured?.slug).toBe('castle-game');
        expect(captured?.submission.media[0]!.ref).toBe(`sha256:${createHash('sha256').update(image).digest('hex')}`);
        expect(captured?.attachments).toEqual([{ index: 0, mime }]);
        expect(capturedMedia).toEqual(image);
        const other = join(root, 'games', 'other');
        mkdirSync(other, { recursive: true });
        const mismatch = await gm(['review', 'post', file], { cwd: other });
        expect(mismatch.err.join(' ')).toContain('game_mismatch: token game castle-game, current game other');
        const relativeFile = join(root, 'relative-round.json');
        writeFileSync(relativeFile, JSON.stringify({ ...submission, media: [{ kind, ref: 'file:missing.png' }] }));
        const missing = await gm(['review', 'post', relativeFile], { cwd: other });
        expect(missing.err.join(' ')).toContain('game_mismatch: token game castle-game, current game other');
        expect(JSON.parse(result.out[0]!)).toEqual({ id: submission.id, round: 1 });
        // Standalone imports can retain a manifest id different from their registered game slug.
        writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify({ id: 'other' }));
        handled = false;
        failRelay = true;
        const refused = await gm(['review', 'post', file], { cwd: root });
        expect(refused.err.join(' ')).toContain('game_mismatch: token game castle-game, requested game other');
      } finally {
        watcher.close();
      }
    },
  );
}
