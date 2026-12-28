import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { LockEntry } from '@ogm/contracts';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { printReports } from '../src/commands/build/assets/print-reports.js';
import { buildAudio } from '../src/commands/build/assets/audio.js';
import type { BuildJob } from '../src/commands/build/assets/types.js';
import { tempDir } from './helpers.js';

const hasFfmpeg = ['ffmpeg', 'ffprobe'].every((tool) => spawnSync(tool, ['-version']).status === 0);

function chunk(id: string, body: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(id, 0);
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body, Buffer.alloc(body.length % 2)]);
}

/** A short tone whose `id3 ` chunk holds cover art. */
function wavWithCover(picture: Buffer): Buffer {
  const format = Buffer.alloc(16);
  format.writeUInt16LE(1, 0);
  format.writeUInt16LE(1, 2);
  format.writeUInt32LE(8_000, 4);
  format.writeUInt32LE(16_000, 8);
  format.writeUInt16LE(2, 12);
  format.writeUInt16LE(16, 14);
  const tone = Buffer.alloc(1_600);
  for (let index = 0; index < 800; index += 1) tone.writeInt16LE(index % 16 < 8 ? 8_000 : -8_000, index * 2);
  /* An ID3v2.3 APIC frame: encoding, MIME type, front-cover type, empty description, picture. */
  const apic = Buffer.concat([Buffer.from('\0image/png\0\x03\0', 'latin1'), picture]);
  const frame = Buffer.alloc(10);
  frame.write('APIC', 0);
  frame.writeUInt32BE(apic.length, 4);
  const tag = Buffer.from('ID3\x03\0\0\0\0\0\0', 'latin1');
  const size = frame.length + apic.length;
  for (let index = 0; index < 4; index += 1) tag[9 - index] = (size >> (7 * index)) & 0x7f;
  const chunks = [chunk('fmt ', format), chunk('data', tone), chunk('id3 ', Buffer.concat([tag, frame, apic]))];
  return chunk('RIFF', Buffer.concat([Buffer.from('WAVE'), ...chunks]));
}

const streams = (file: string) =>
  execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file])
    .toString()
    .trim()
    .split('\n');

const cover = () =>
  sharp({ create: { width: 64, height: 64, channels: 3, background: '#c33' } })
    .png()
    .toBuffer();

describe('gm build assets output', () => {
  it('ends with why the budget failed, after both tables', () => {
    const lines: string[] = [];
    const add = (line: string) => lines.push(line);
    const report = (phase: string, exceeded: unknown[]) =>
      ({ tier: 'mobile', phase, bytes: 2, files: 1, tris: 0, gpuTexMB: 0, maxTexture: 0, exceeded }) as never;

    printReports(
      { out: add, err: add },
      [report('lazy:boss', [{ metric: 'bytes', value: 2, limit: 1 }]), report('lazy:late', [])],
      [{ profile: 'mini', tier: 'mobile', bundleBytes: 2, bootBytes: 2, exceeded: [] } as never],
      'mobile',
    );

    expect(lines.at(-1)).toBe('mobile budget exceeded: lazy:boss bytes 2 > 1');
    expect(lines).toHaveLength(6);
  });

  it.skipIf(!hasFfmpeg).each(['mobile', 'mini'] as const)(
    'drops cover art from a converted sound (%s)',
    async (tier) => {
      const dir = tempDir('gm-audio-cover-');
      const source = join(dir, 'hit.wav');
      writeFileSync(source, wavWithCover(await cover()));
      expect(streams(source)).toContain('video');
      const entry = {
        id: 't3:fixture/sfx/hit',
        license: 'CC0-1.0',
        rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
      } as unknown as LockEntry;
      const job: BuildJob = {
        kind: 'audio',
        cacheKind: 'sfx',
        slug: 'hit',
        items: [{ entry, source }],
        tiers: [tier],
        recipe: {},
      };

      const built = await buildAudio(job);

      const output = join(dir, 'out.mp3');
      writeFileSync(output, Object.values(built.buffers)[0]!);
      expect(streams(output)).toEqual(['audio']);
    },
    60_000,
  );
});
