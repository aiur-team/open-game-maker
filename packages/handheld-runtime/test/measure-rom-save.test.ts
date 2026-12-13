import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../scripts/measure-rom-save.ts', import.meta.url));
const sampleNames = ['fresh', 'mid', 'late'] as const;
const sramLength = 32_768;
const game = 'synthetic-game';
const build = 'synthetic-build';
const signature = Buffer.alloc(64, 127).toString('base64url');
const privateMarker = 'prf_00000000000000000000000001';
const scratchDirectories: string[] = [];

afterEach(() => {
  for (const directory of scratchDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function sha256(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}

function record(sram: Buffer, seq = 1, buildId = build) {
  return Buffer.from(
    JSON.stringify({
      at: '2026-12-12T12:00:00.000Z',
      baseRevision: 0,
      build: buildId,
      clock: 'untrusted',
      data: sram.toString('base64'),
      device: 'dev_00000000000000000000000001',
      game,
      id: `dev_00000000000000000000000001:${seq}`,
      profile: privateMarker,
      reason: 'checkpoint',
      saveSchemaVersion: 1,
      seq,
      sig: signature,
      slot: 'auto',
      type: 'save',
      v: 1,
    }),
  );
}

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'ogm-measure-rom-save-'));
  scratchDirectories.push(directory);
  const rom = Buffer.from('synthetic ROM fixture');
  const baseline = Buffer.alloc(sramLength, 255);
  for (let offset = 24_576; offset < 28_672; offset += 32) {
    createHash('sha256').update(String(offset)).digest().copy(baseline, offset);
  }
  const config = {
    firmware: 'synthetic-firmware',
    core: 'synthetic-core',
    game,
    build,
    rom: { path: 'synthetic.gba', sha256: sha256(rom) },
    baseline: { path: 'baseline.srm', sha256: sha256(baseline), version: 'baseline-v1' },
    samples: {
      fresh: { sram: 'fresh.srm', record: 'fresh.json' },
      mid: { sram: 'mid.srm', record: 'mid.json' },
      late: { sram: 'late.srm', record: 'late.json' },
    },
  };
  const write = (path: string, bytes: Uint8Array) => writeFileSync(join(directory, path), bytes);
  write(config.rom.path, rom);
  write(config.baseline.path, baseline);
  const samples = sampleNames.map((name, index) => {
    const bytes = Buffer.from(baseline);
    bytes.fill(index, 1024 * index, 1024 * (index + 1));
    const signed = record(bytes, index + 1);
    write(config.samples[name].sram, bytes);
    write(config.samples[name].record, signed);
    return { name, bytes, signed };
  });
  return {
    config,
    directory,
    baseline,
    samples,
    write,
    run() {
      const configPath = join(directory, 'config.json');
      writeFileSync(configPath, JSON.stringify(config));
      return spawnSync(process.execPath, [script, configPath], { encoding: 'utf8', timeout: 5000 });
    },
  };
}

describe('ROM save measurement', () => {
  it('reports exact record compression and envelope overhead without disclosing sample data', () => {
    const input = fixture();
    const { config, samples, baseline, directory } = input;
    const dictionary = Buffer.from(baseline.toString('base64'));
    const result = input.run();
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      firmware: config.firmware,
      core: config.core,
      game,
      build,
      romSha256: config.rom.sha256,
      baselineVersion: config.baseline.version,
      samples: Object.fromEntries(
        samples.map(({ name, bytes, signed }) => {
          const full = deflateRawSync(signed, { level: 9 }).length;
          const knownBase = deflateRawSync(signed, { level: 9, dictionary }).length;
          expect(readFileSync(join(directory, config.samples[name].sram)).equals(bytes)).toBe(true);
          expect(readFileSync(join(directory, config.samples[name].record)).equals(signed)).toBe(true);
          return [
            name,
            {
              sramBytes: bytes.length,
              signedRecordBytes: signed.length,
              full: { deflateBytes: full, overheadBytes: 1, envelopeBytes: full + 1 },
              knownBase: { deflateBytes: knownBase, overheadBytes: 33, envelopeBytes: knownBase + 33 },
            },
          ];
        }),
      ),
    });
    expect(result.stdout).not.toContain(directory);
    expect(result.stdout).not.toContain(signature);
    expect(result.stdout).not.toContain(privateMarker);
  });

  it.each([
    ['different ROM bytes', (input) => input.write(input.config.rom.path, Buffer.from('another ROM'))],
    [
      'wrong SRAM length',
      (input) => {
        const oversized = Buffer.alloc(sramLength + 1);
        input.write(input.config.samples.fresh.sram, oversized);
        input.write(input.config.samples.fresh.record, record(oversized));
      },
    ],
    [
      'wrong record build',
      (input) => input.write(input.config.samples.fresh.record, record(input.samples[0].bytes, 1, 'other-build')),
    ],
    ['different SRAM bytes', (input) => input.write(input.config.samples.fresh.sram, Buffer.alloc(sramLength))],
    ['unreadable sample file', (input) => (input.config.samples.fresh.record = 'private-missing-file.json')],
    ['invalid record JSON', (input) => input.write(input.config.samples.fresh.record, Buffer.from(privateMarker))],
    [
      'canonical record missing its base revision',
      (input) => {
        const signed = JSON.parse(input.samples[0].signed.toString('utf8')) as Record<string, unknown>;
        delete signed.baseRevision;
        input.write(input.config.samples.fresh.record, Buffer.from(JSON.stringify(signed)));
      },
    ],
    [
      'reformatted record JSON',
      (input) => {
        const formatted = JSON.stringify(JSON.parse(input.samples[0].signed.toString('utf8')), null, 2);
        input.write(input.config.samples.fresh.record, Buffer.from(formatted));
      },
    ],
    [
      'compact record JSON with reordered keys',
      (input) => {
        const signed = JSON.parse(input.samples[0].signed.toString('utf8')) as Record<string, unknown>;
        const reordered = Object.fromEntries(Object.entries(signed).reverse());
        input.write(input.config.samples.fresh.record, Buffer.from(JSON.stringify(reordered)));
      },
    ],
  ] satisfies [string, (input: ReturnType<typeof fixture>) => void][])(
    'rejects %s without leaking input',
    (_label, corrupt) => {
      const input = fixture();
      corrupt(input);
      const result = input.run();
      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).not.toBe('');
      expect(result.stderr).not.toContain(script);
      expect(result.stderr).not.toContain(input.directory);
      expect(result.stderr).not.toContain('private-missing-file.json');
      expect(result.stderr).not.toContain(privateMarker);
      expect(result.stderr).not.toContain(signature);
    },
  );

  it('rejects a different baseline of the correct size', () => {
    const input = fixture();
    const changed = Buffer.from(input.baseline);
    changed[0] = 0;
    input.write(input.config.baseline.path, changed);
    const result = input.run();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim()).toBe('Baseline SRAM SHA-256 mismatch.');
  });

  it('rejects reusing one signed capture as two checkpoints', () => {
    const input = fixture();
    input.config.samples.mid = input.config.samples.fresh;
    const result = input.run();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim()).toBe('mid signed record was already used for another sample.');
  });
});
