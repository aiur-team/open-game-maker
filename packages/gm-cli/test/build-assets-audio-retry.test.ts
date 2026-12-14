import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { LockEntry } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { buildAudio, oneShotGainDb, type Mp3Encoder } from '../src/commands/build/assets/audio.js';
import { loadCached, saveBuilt } from '../src/commands/build/assets/cache.js';
import { sha256 } from '../src/commands/build/assets/files.js';
import type { BuildJob } from '../src/commands/build/assets/types.js';
import { tempDir } from './helpers.js';

const MP3 = Buffer.from('ID3 fake mp3 bytes');

function job(): BuildJob {
  const source = join(tempDir('gm-audio-source-'), 'theme.wav');
  writeFileSync(source, 'RIFF');
  const entry = {
    id: 't3:fixture/music/theme',
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
  } as unknown as LockEntry;
  return {
    kind: 'audio',
    cacheKind: 'sfx',
    slug: 'theme',
    items: [{ entry, source }],
    tiers: ['mobile'],
    recipe: {},
  };
}

/** An encoder that plays back a script of outcomes, one per call: 'fail' (Conversion failed), 'empty' or 'ok'. */
function scripted(outcomes: Array<'fail' | 'empty' | 'ok'>): {
  encode: Mp3Encoder;
  calls: () => number;
  gains: () => Array<number | null>;
} {
  let calls = 0;
  const gains: Array<number | null> = [];
  const encode: Mp3Encoder = async (_source, target, gainDb) => {
    gains.push(gainDb);
    const outcome = outcomes[calls++];
    if (outcome === 'fail') {
      writeFileSync(target, '');
      throw Object.assign(new Error('Command failed: ffmpeg'), { stderr: 'Error while filtering\nConversion failed!' });
    }
    writeFileSync(target, outcome === 'empty' ? '' : MP3);
  };
  return { encode, calls: () => calls, gains: () => gains };
}

describe('gm build assets audio conversion under load', () => {
  it('retries a failed conversion once and keeps the failed stderr in the build log', async () => {
    const log: string[] = [];
    const { encode, calls, gains } = scripted(['fail', 'ok']);

    const built = await buildAudio(
      job(),
      (line) => log.push(line),
      encode,
      async () => -12,
    );

    expect(calls()).toBe(2);
    expect(gains()).toEqual([10.5, 10.5]);
    expect(Object.values(built.buffers)).toEqual([MP3]);
    expect(log.join('\n')).toContain('Conversion failed!');
  });

  it('retries a failed peak probe once before encoding', async () => {
    const log: string[] = [];
    const { encode, calls, gains } = scripted(['ok']);
    let probes = 0;
    const built = await buildAudio(
      job(),
      (line) => log.push(line),
      encode,
      async () => {
        probes += 1;
        if (probes === 1) throw new Error('transient probe error');
        return -12;
      },
    );

    expect(probes).toBe(2);
    expect(calls()).toBe(1);
    expect(gains()).toEqual([10.5]);
    expect(Object.values(built.buffers)).toEqual([MP3]);
    expect(log.join('\n')).toContain('transient probe error');
  });

  it('treats a 0-byte output as a failure and gives up after one retry', async () => {
    const log: string[] = [];
    const { encode, calls } = scripted(['empty', 'empty', 'ok']);

    await expect(
      buildAudio(
        job(),
        (line) => log.push(line),
        encode,
        async () => -1.5,
      ),
    ).rejects.toThrow('ffmpeg wrote an empty file');
    expect(calls()).toBe(2);
    expect(log).toHaveLength(2);
  });

  it('names a timeout kill and keeps the end of a \\r progress run, not its head', async () => {
    // ffmpeg ends each progress update with \r; a 120 s timeout once surfaced only as the head of that run.
    const progress = Array.from({ length: 400 }, (_, i) => `size= ${i}KiB time=00:00:${i} speed=2.4x`).join('\r');
    const encode: Mp3Encoder = async () => {
      throw Object.assign(new Error('Command failed: ffmpeg'), {
        killed: true,
        signal: 'SIGKILL',
        code: null,
        stderr: `Output #0, mp3\n${progress}\r`,
      });
    };
    const failure = buildAudio({ ...job(), cacheKind: 'music' }, () => {}, encode);
    await expect(failure).rejects.toThrow(/ffmpeg failed: killed by SIGKILL \(gm timeout\) \| .*time=00:00:399/);
    await expect(failure).rejects.not.toThrow(/time=00:00:0 /);
  });

  it('keeps the exit code and the final error line of a failed conversion', async () => {
    const encode: Mp3Encoder = async () => {
      throw Object.assign(new Error('Command failed: ffmpeg'), {
        code: 1,
        signal: null,
        stderr:
          'size= 1KiB time=00:00:01\rsize= 2KiB time=00:00:02\r[out#0/mp3] Error writing trailer: No space left on device\nConversion failed!\n',
      });
    };
    await expect(buildAudio({ ...job(), cacheKind: 'music' }, () => {}, encode)).rejects.toThrow(
      'ffmpeg failed: exit code 1 | [out#0/mp3] Error writing trailer: No space left on device | Conversion failed!',
    );
  });

  it('normalizes peaks while leaving silence and capped quiet cues unchanged', () => {
    expect(oneShotGainDb(-12)).toBe(10.5);
    expect(oneShotGainDb(-1.5)).toBe(0);
    expect(oneShotGainDb(null)).toBe(0);
    expect(oneShotGainDb(-80)).toBe(24);
  });

  it('loudness-normalizes music instead of peak-normalizing it', async () => {
    const { encode, gains } = scripted(['ok']);
    const music = { ...job(), cacheKind: 'music' as const };
    await buildAudio(
      music,
      () => {},
      encode,
      async () => {
        throw new Error('music should not be measured');
      },
    );
    expect(gains()).toEqual([null]);
  });

  it('never caches a 0-byte output and never serves one an older build cached', async () => {
    const cwd = tempDir('gm-audio-cache-');
    const cacheDir = join(cwd, '.gm/cache/assets');
    const outDir = join(cwd, 'public/a');
    const empty = Buffer.alloc(0);
    const name = `${sha256(empty)}.mp3`;
    const result = {
      files: { [name]: { bytes: 0, decoders: [] } },
      assets: { 't3:fixture/music/theme': { file: { '*': name }, license: { id: 'CC0-1.0', use: 'any' as const } } },
    };

    await saveBuilt({ sourceHash: 'source', key: 'fresh' }, cacheDir, cwd, outDir, {
      ...result,
      buffers: { [name]: empty },
    });
    expect(() => readdirSync(cacheDir)).toThrow();

    mkdirSync(join(cacheDir, 'poisoned/files'), { recursive: true });
    writeFileSync(join(cacheDir, 'poisoned/files', name), empty);
    writeFileSync(join(cacheDir, 'poisoned/result.json'), JSON.stringify(result));
    await expect(loadCached({ sourceHash: 'source', key: 'poisoned' }, cacheDir, cwd, outDir)).resolves.toBeNull();
  });
});
