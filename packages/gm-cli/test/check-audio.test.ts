import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';
import { parseEbur128 } from '../src/commands/check/audio.js';

it('reads integrated loudness and true peak from the final ebur128 summary', () => {
  expect(parseEbur128('I: -70.0 LUFS\nSummary:\nI: -18.0 LUFS\nTrue peak:\nPeak: -1.2 dBFS')).toMatchObject({
    withinLoudnessTarget: true,
    withinPeakTarget: true,
  });
});

const ffmpegAvailable = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

it.skipIf(!ffmpegAvailable)(
  'measures rendered audio and enforces -18 LUFS ±2 and -1 dBFS true peak',
  async () => {
    const root = tempDir('gm-check-audio-');
    const loud = join(root, 'target.wav');
    const quiet = join(root, 'quiet.wav');
    const peak = join(root, 'peak.wav');
    const publicDir = join(root, 'public', 'assets');
    mkdirSync(publicDir, { recursive: true });
    const cuePath = join(publicDir, 'cue.wav');
    writeFileSync(
      join(publicDir, 'manifest.json'),
      JSON.stringify({ assets: { 'cue-id': { file: { '*': '/a/cue.wav' } } } }),
    );
    const render = (path: string, volume: number) =>
      execFileSync('ffmpeg', [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=440:duration=2,volume=${volume}`,
        '-c:a',
        'pcm_s16le',
        path,
      ]);
    render(loud, 1.6);
    render(quiet, 1);
    render(cuePath, 0.5);
    execFileSync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-af',
      'volume=8',
      '-c:a',
      'pcm_s16le',
      peak,
    ]);

    const pass = await gm(['check', 'audio', '--file', loud], { cwd: root });
    expect(pass.code).toBe(0);
    expect(pass.out.join('\n')).toContain('target -18 ±2');
    expect(pass.out.join('\n')).toContain('maximum -1');
    expect(pass.out.join('\n')).toContain('cue cue-id');

    writeFileSync(join(root, 'outside.wav'), 'outside');
    writeFileSync(
      join(publicDir, 'manifest.json'),
      JSON.stringify({ assets: { escape: { file: { '*': '/../../outside.wav' } } } }),
    );
    await expect(gm(['check', 'audio', '--file', loud], { cwd: root })).rejects.toThrow(
      'audio cue escape is outside public/assets or is not a file',
    );
    writeFileSync(
      join(publicDir, 'manifest.json'),
      JSON.stringify({ assets: { 'cue-id': { file: { '*': '/a/cue.wav' } } } }),
    );

    const fail = await gm(['check', 'audio', '--file', quiet], { cwd: root });
    expect(fail.code).toBe(1);
    expect(fail.err.join('\n')).toContain('outside the -18 ±2 LUFS target');

    const peakFail = await gm(['check', 'audio', '--file', peak], { cwd: root });
    expect(peakFail.code).toBe(1);
    expect(peakFail.err.join('\n')).toContain('true peak is above the -1 dBFS maximum');

    const miniCue = `${'a'.repeat(64)}.mp3`;
    const builtAssets = join(root, 'public', 'a');
    mkdirSync(builtAssets);
    execFileSync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      peak,
      '-af',
      'volume=1.2',
      '-ac',
      '1',
      '-ar',
      '22050',
      '-b:a',
      '64k',
      join(builtAssets, miniCue),
    ]);
    writeFileSync(
      join(publicDir, 'manifest.json'),
      JSON.stringify({
        tiers: ['mini'],
        assets: { 'mini-cue': { file: { mini: `/a/${miniCue}`, '*': '/a/cue.wav' } } },
      }),
    );
    const miniFail = await gm(['check', 'audio', '--file', loud], { cwd: root });
    expect(miniFail.code).toBe(1);
    expect(miniFail.err.join('\n')).toContain('cue mini-cue peak is above the -1 dBFS maximum');
    rmSync(root, { recursive: true, force: true });
  },
  30_000,
);
