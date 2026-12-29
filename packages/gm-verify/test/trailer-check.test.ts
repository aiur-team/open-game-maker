import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { arcFailures, checkTrailer, TRAILER_FILE, TRAILER_RECORD, trailerRecord } from '../src/trailer-check.js';
import { writeTrailerMusic } from '../src/trailer-music.js';

const ffmpegAvailable = ['ffmpeg', 'ffprobe'].every(
  (binary) => spawnSync(binary, ['-version'], { stdio: 'ignore' }).status === 0,
);
const none = { selectors: [], routes: [] };
let dir = '';
const SONG = '0'.repeat(64);
// the tone under every fixture, longer than any of them
const findSong = () => {
  const song = join(dir, 'song.wav');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=duration=40', song]);
  return song;
};
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'trailer-check-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A clip at the given size (15 s unless told) with optional AAC audio, plus a capture record when asked. */
function trailer(
  size: string,
  options: {
    audio?: boolean;
    record?: boolean;
    file?: string;
    seconds?: number;
    codec?: string;
    profile?: string;
    level?: string;
    pixFmt?: string;
    faststart?: boolean;
    musicRestartAt?: number;
  } = {},
) {
  const seconds = options.seconds ?? 15;
  const file = join(dir, options.file ?? TRAILER_FILE);
  const restartAt = options.musicRestartAt;
  // A rising tone makes a source reset at the cut audible, even with no silence between clips.
  const audio = restartAt
    ? `aevalsrc=0.2*sin(2*PI*(220*t+8*mod(t\\,${restartAt})^2)):d=${seconds}`
    : `sine=duration=${seconds}`;
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=green:size=${size}:duration=${seconds}:rate=2`,
    ...(options.audio === false ? [] : ['-f', 'lavfi', '-i', audio, '-c:a', 'aac']),
    '-c:v',
    options.codec ?? 'libx264',
    '-preset',
    'fast',
    ...(options.codec === 'mpeg4' ? [] : ['-profile:v', options.profile ?? 'main', '-level:v', options.level ?? '4.1']),
    '-pix_fmt',
    options.pixFmt ?? 'yuv420p',
    ...(options.faststart === false ? [] : ['-movflags', '+faststart']),
    '-shortest',
    file,
  ]);
  const record = trailerRecord(
    readFileSync(file),
    2,
    none,
    restartAt ? [{ seconds: restartAt }, { seconds: seconds - restartAt }] : [{ scenario: 'combo', seconds }],
  );
  if (options.record !== false) writeFileSync(join(dir, TRAILER_RECORD), JSON.stringify(record));
  const source = 'fixture-tone';
  if (restartAt) {
    writeFileSync(
      join(dir, 'trailer-landscape.music.json'),
      JSON.stringify({
        version: 2,
        sha256: record.sha256,
        segments: [
          { source, sha256: SONG, start: 0, end: restartAt, sourceStart: 0 },
          { source, sha256: SONG, start: restartAt, end: seconds, sourceStart: 0 },
        ],
      }),
    );
  } else {
    writeTrailerMusic(file, seconds, [{ source, sha256: SONG, start: 0, end: seconds, sourceStart: 0 }]);
  }
}

it('fails when the trailer is missing, before needing ffprobe', () => {
  expect(checkTrailer(dir, none)).toEqual([`${TRAILER_FILE} is missing from ${dir}`]);
});

it.skipIf(!ffmpegAvailable)(
  'passes the one 1280×720 H.264 and AAC gameplay trailer (requires ffmpeg)',
  () => {
    trailer('1280x720');
    expect(checkTrailer(dir, none, findSong)).toEqual([]);
  },
  60_000,
);

it.skipIf(!ffmpegAvailable)(
  'rejects an AAC soundtrack that restarts at a scene cut (requires ffmpeg)',
  () => {
    trailer('1280x720', { musicRestartAt: 8 });
    expect(checkTrailer(dir, none, findSong)).toEqual([
      'music discontinuity at 8s: a track change or restart needs a crossfade of at least one beat',
    ]);
  },
  60_000,
);

it.skipIf(!ffmpegAvailable)(
  'fails without a music record for the delivered MP4 (requires ffmpeg)',
  () => {
    trailer('1280x720');
    const proof = join(dir, 'trailer-landscape.music.json');
    const record = JSON.parse(readFileSync(proof, 'utf8')) as { sha256: string };
    writeFileSync(proof, JSON.stringify({ ...record, sha256: '0'.repeat(64) }));
    expect(checkTrailer(dir, none, findSong)).toEqual([
      'trailer-landscape.music.json records a different video; capture or assemble the trailer again',
    ]);
    rmSync(proof);
    expect(checkTrailer(dir, none, findSong)).toEqual([
      'trailer-landscape.music.json is missing; capture or assemble the trailer again',
    ]);
  },
  60_000,
);

it('allows a planned crossfade only on the outgoing phrase boundary and for at least one beat', () => {
  const file = join(dir, TRAILER_FILE);
  writeFileSync(file, 'fixture');
  const outro = { source: 'world', sha256: SONG, start: 0, end: 8.5, bpm: 120, sourceStart: 0 };
  const intro = { source: 'battle', sha256: SONG, start: 8, end: 15, bpm: 120, sourceStart: 4, crossfade: 0.5 };
  expect(writeTrailerMusic(file, 15, [outro, intro])).toBe(join(dir, 'trailer-landscape.music.json'));
  expect(() =>
    writeTrailerMusic(file, 15, [
      { ...outro, end: 8.25 },
      { ...intro, crossfade: 0.25 },
    ]),
  ).toThrow('crossfade of at least one beat');
  expect(() =>
    writeTrailerMusic(file, 15, [
      { ...outro, end: 7.5 },
      { ...intro, start: 7 },
    ]),
  ).toThrow('crossfade must start on a phrase boundary');
});

it.skipIf(!ffmpegAvailable)(
  'rejects incompatible H.264 profile, level, pixel format and MP4 layout (requires ffmpeg)',
  () => {
    trailer('1280x720', { profile: 'high444', level: '6.2', pixFmt: 'yuv444p', faststart: false });
    const failures = checkTrailer(dir, none, findSong);
    expect(failures).toContain(`${TRAILER_FILE} must use H.264 Main profile`);
    expect(failures).toContain(`${TRAILER_FILE} must use H.264 level 4.1 or lower`);
    expect(failures).toContain(`${TRAILER_FILE} must use yuv420p`);
    expect(failures).toContain(`${TRAILER_FILE} must place moov before mdat (faststart)`);
  },
  60_000,
);

it.skipIf(!ffmpegAvailable)(
  'fails a portrait or non-16:9 cut and a second trailer file (requires ffmpeg)',
  () => {
    trailer('1080x1920');
    trailer('1080x1920', { file: 'trailer-portrait.mp4', record: false });
    const failures = checkTrailer(dir, none, findSong);
    expect(failures).toContain(`${TRAILER_FILE} is 1080×1920, not 16:9 landscape`);
    expect(failures).toContain(`trailer-portrait.mp4 is a second trailer; a game ships only ${TRAILER_FILE}`);
  },
  60_000,
);

it.skipIf(!ffmpegAvailable)(
  'fails a 16:9 cut below delivery size or without AAC audio (requires ffmpeg)',
  () => {
    trailer('640x360', { audio: false });
    expect(checkTrailer(dir, none, findSong)).toEqual([
      `${TRAILER_FILE} is 640×360, not 1280×720`,
      `${TRAILER_FILE} has no AAC audio`,
    ]);
  },
  60_000,
);

it.skipIf(!ffmpegAvailable)(
  'fails without a capture record, or with one for another video (requires ffmpeg)',
  () => {
    trailer('1280x720', { record: false });
    expect(checkTrailer(dir, none, findSong)).toEqual([
      `${TRAILER_RECORD} is missing; capture the trailer with gm trailer`,
    ]);
    writeFileSync(
      join(dir, TRAILER_RECORD),
      JSON.stringify(trailerRecord(Buffer.from('other'), 2, none, [{ seconds: 15 }])),
    );
    expect(checkTrailer(dir, none, findSong)).toEqual([
      `${TRAILER_RECORD} records a different video; capture the trailer again with gm trailer`,
    ]);
  },
  60_000,
);

it.skipIf(!ffmpegAvailable)(
  'fails menu frames and a capture made before the manifest named its menus (requires ffmpeg)',
  () => {
    trailer('1280x720');
    const record = JSON.parse(readFileSync(join(dir, TRAILER_RECORD), 'utf8')) as ReturnType<typeof trailerRecord>;
    record.scenes[0]!.inPlay = 4;
    writeFileSync(join(dir, TRAILER_RECORD), JSON.stringify(record));
    expect(checkTrailer(dir, { selectors: ["[data-screen='title']"], routes: [] }, findSong)).toEqual([
      'scene 1 (combo) shows a menu in 26 of 30 frames; trailers are gameplay only',
      "the capture predates the manifest's menu markers ([data-screen='title']); capture the trailer again",
    ]);
  },
  60_000,
);

it.skipIf(!ffmpegAvailable)(
  'fails a trailer shorter than 15 s or over 30 s (requires ffmpeg)',
  () => {
    trailer('1280x720', { seconds: 1 });
    expect(checkTrailer(dir, none, findSong)).toEqual([`${TRAILER_FILE} runs 1.000000 s; a trailer runs 15–30 s`]);
    trailer('1280x720', { seconds: 31 });
    expect(checkTrailer(dir, none, findSong)).toEqual([`${TRAILER_FILE} runs 31.000000 s; a trailer runs 15–30 s`]);
  },
  60_000,
);

it.skipIf(!ffmpegAvailable)(
  'fails a non-H.264 video and an unreadable file (requires ffmpeg)',
  () => {
    trailer('1280x720', { codec: 'mpeg4' });
    expect(checkTrailer(dir, none, findSong)).toEqual([`${TRAILER_FILE} video is mpeg4, not H.264`]);
    writeFileSync(join(dir, TRAILER_FILE), 'not a video');
    expect(checkTrailer(dir, none, findSong)).toEqual([
      `${TRAILER_FILE} is not a readable video; capture the trailer again with gm trailer`,
    ]);
  },
  60_000,
);

it.skipIf(!ffmpegAvailable)(
  'fails a malformed record and one made before a manifest route (requires ffmpeg)',
  () => {
    trailer('1280x720');
    const record = readFileSync(join(dir, TRAILER_RECORD), 'utf8');
    expect(checkTrailer(dir, { selectors: [], routes: ['#menu'] }, findSong)).toEqual([
      "the capture predates the manifest's menu markers (#menu); capture the trailer again",
    ]);
    writeFileSync(join(dir, TRAILER_RECORD), JSON.stringify({ ...JSON.parse(record), scenes: [{ frames: 30 }] }));
    expect(checkTrailer(dir, none, findSong)).toEqual([
      `${TRAILER_RECORD} is unreadable; capture the trailer again with gm trailer`,
    ]);
  },
  60_000,
);

// Kevin 2026-12-17 (preference trailer-arc): the premise is short lines over the game's intro scenes, features get
// 1–2 word overlays, and the cut ends on a closing line. Only the opening premise may leave play.
const scene = (frames: number, extra: Partial<ReturnType<typeof trailerRecord>['scenes'][number]> = {}) => ({
  scenario: null,
  seconds: frames / 30,
  frames,
  inPlay: frames,
  ...extra,
});

it('accepts intro story scenes with premise lines, feature overlays and a closing line', () => {
  expect(
    arcFailures([
      scene(60, { kind: 'story', inPlay: 0, overlay: 'Loki took the house' }),
      scene(60, { kind: 'story', inPlay: 10, overlay: 'Roll to escape' }),
      scene(90, { overlay: 'Power ups' }),
      scene(90, { overlay: 'How long will you survive?' }),
    ]),
  ).toEqual([]);
});

it('keeps every frame after the premise in play', () => {
  expect(arcFailures([scene(60, { kind: 'story', overlay: 'Once upon' }), scene(90, { inPlay: 80 })])).toEqual([
    'scene 2 shows a menu in 10 of 90 frames; trailers are gameplay only',
  ]);
});

/* Kevin, 2026-12-29: "important things like showing character selection are skipped". */
it('accepts a short choice screen that leads straight into its play, and refuses a lingering or idle one', () => {
  const choice = (seconds: number) => scene(30, { kind: 'choice', inPlay: 0, seconds });
  expect(arcFailures([choice(1), scene(60), choice(1), scene(60)])).toEqual([]);
  expect(arcFailures([choice(3), scene(60), choice(1), choice(1), scene(60), choice(1)])).toEqual([
    'scene 1 stays on a choice for 3 s; cut to its effect within 2 s',
    'scene 3 is a choice without the play it leads to; follow it with gameplay',
    'scene 6 is a choice without the play it leads to; follow it with gameplay',
  ]);
});

it('refuses story scenes after gameplay, without a line, or filling the trailer', () => {
  expect(
    arcFailures([
      scene(30, { kind: 'story', inPlay: 0 }),
      scene(30),
      scene(30, { kind: 'story', inPlay: 0, overlay: 'Later' }),
    ]),
  ).toEqual([
    'story scenes fill more than half the trailer; trailers are mostly gameplay',
    'scene 1 is story without its premise line',
    'scene 3 is story after gameplay; story scenes open the trailer with the premise',
  ]);
  expect(arcFailures([scene(30, { kind: 'story', overlay: 'Only a story' })])).toEqual([
    'every scene is story; the premise opens a gameplay trailer',
  ]);
});

it('caps feature overlays at two words and lines at six', () => {
  expect(
    arcFailures([
      scene(30, { kind: 'story', overlay: 'one two three four five six seven' }),
      scene(90, { overlay: 'Lots of power ups' }),
      scene(90, { overlay: 'How long will you survive?' }),
    ]),
  ).toEqual([
    'scene 1 overlay "one two three four five six seven" runs over 6 words',
    'scene 2 overlay "Lots of power ups" runs over 2 words',
  ]);
});

it.skipIf(!ffmpegAvailable)(
  'passes an assembled trailer whose record opens on a story scene outside play (requires ffmpeg)',
  () => {
    trailer('1280x720');
    const record = JSON.parse(readFileSync(join(dir, TRAILER_RECORD), 'utf8')) as ReturnType<typeof trailerRecord>;
    record.scenes = [
      scene(6, { kind: 'story', inPlay: 0, overlay: 'The house awaits' }),
      scene(24, { overlay: 'How long will you survive?' }),
    ];
    writeFileSync(join(dir, TRAILER_RECORD), JSON.stringify(record));
    expect(checkTrailer(dir, none, findSong)).toEqual([]);
  },
  60_000,
);
