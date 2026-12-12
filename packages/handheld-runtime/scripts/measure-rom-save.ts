import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { z } from 'zod';

const SRAM_BYTES = 32 * 1024;
const VERSION_BYTES = 1;
const BASE_DIGEST_BYTES = 32;
const SAMPLE_NAMES = ['fresh', 'mid', 'late'] as const;

const text = z.string().min(1);
const pinnedFile = z.object({ path: text, sha256: z.string().regex(/^[a-f0-9]{64}$/u) });
const sample = z.object({ sram: text, record: text });
const configSchema = z.object({
  firmware: text,
  core: text,
  game: text,
  build: text,
  rom: pinnedFile,
  baseline: pinnedFile.extend({ version: text }),
  samples: z.object({ fresh: sample, mid: sample, late: sample }),
});

const stableId = z.string().regex(/^(?:[a-z][a-z0-9]*_)?[0-7][0-9A-HJKMNP-TV-Z]{25}$/u);
const artifactId = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => !/[\uD800-\uDFFF]/u.test(value));

// The DeviceStore contract is still in flight. Require its complete flat version 1 SRAM record for measurement.
const recordSchema = z
  .strictObject({
    v: z.literal(1),
    type: z.literal('save'),
    id: text,
    device: stableId,
    seq: z.number().int().nonnegative(),
    game: artifactId,
    release: artifactId.optional(),
    build: artifactId,
    profile: stableId,
    at: z.iso.datetime({ offset: true }),
    clock: z.enum(['trusted', 'untrusted']),
    slot: z.enum(['auto', '1', '2', '3']),
    reason: z.enum(['pause', 'checkpoint', 'interval', 'hidden', 'manual', 'migration', 'update']),
    baseRevision: z.number().int().nonnegative(),
    saveSchemaVersion: z.literal(1),
    data: z.string(),
    sig: z.string().regex(/^[A-Za-z0-9_-]{85}[AQgw]$/u),
  })
  .refine(({ id, device, seq }) => id === `${device}:${seq}`);

function read(path: string, label: string): Buffer {
  try {
    return readFileSync(path);
  } catch {
    throw new Error(`Could not read ${label}.`);
  }
}

function parse<T>(bytes: Buffer, schema: z.ZodType<T>, label: string): T {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error(`${label} must be UTF-8 JSON.`);
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(`${label} has an invalid format.`);
  return parsed.data;
}

function verifyDigest(bytes: Buffer, sha256: string, label: string): void {
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error(`${label} SHA-256 mismatch.`);
}

function readSram(path: string, label: string): Buffer {
  const bytes = read(path, label);
  if (bytes.length !== SRAM_BYTES) throw new Error(`${label} must be exactly 32768 bytes.`);
  return bytes;
}

function measure(record: Buffer, overheadBytes: number, dictionary?: Buffer) {
  const compressed = deflateRawSync(record, { level: 9, dictionary });
  if (!inflateRawSync(compressed, { dictionary }).equals(record)) {
    throw new Error('DEFLATE round trip changed the signed record.');
  }

  return { deflateBytes: compressed.length, overheadBytes, envelopeBytes: compressed.length + overheadBytes };
}

function run(configPath: string) {
  const config = parse(read(configPath, 'capture config'), configSchema, 'Capture config');
  const dir = dirname(resolve(configPath));
  const { firmware, core, game, build, rom, baseline } = config;
  verifyDigest(read(resolve(dir, rom.path), 'ROM'), rom.sha256, 'ROM');
  const baseSram = readSram(resolve(dir, baseline.path), 'Baseline SRAM');
  verifyDigest(baseSram, baseline.sha256, 'Baseline SRAM');

  // The signed record contains Base64 text. DEFLATE uses the final window of the dictionary.
  const dictionary = Buffer.from(baseSram.toString('base64'), 'ascii');
  const recordIds = new Set<string>();
  const samples = Object.fromEntries(
    SAMPLE_NAMES.map((name) => {
      const { sram, record } = config.samples[name];
      const bytes = readSram(resolve(dir, sram), `${name} SRAM`);
      const label = `${name} signed record`;
      const recordBytes = read(resolve(dir, record), label);
      const signed = parse(recordBytes, recordSchema, label);
      if (!recordBytes.equals(Buffer.from(JSON.stringify(signed, Object.keys(signed).sort())))) {
        throw new Error(`${label} must be the original canonical JSON from the device store.`);
      }
      if (signed.game !== game || signed.build !== build) {
        throw new Error(`${name} signed record does not match the expected game and build.`);
      }
      if (signed.data !== bytes.toString('base64')) {
        throw new Error(`${name} signed record does not match the captured SRAM.`);
      }
      if (recordIds.has(signed.id)) throw new Error(`${label} was already used for another sample.`);
      recordIds.add(signed.id);
      return [
        name,
        {
          sramBytes: bytes.length,
          signedRecordBytes: recordBytes.length,
          full: measure(recordBytes, VERSION_BYTES),
          knownBase: measure(recordBytes, VERSION_BYTES + BASE_DIGEST_BYTES, dictionary),
        },
      ];
    }),
  );
  return { firmware, core, game, build, romSha256: rom.sha256, baselineVersion: baseline.version, samples };
}

try {
  const [configPath, extra] = process.argv.slice(2);
  if (!configPath || extra !== undefined) throw new Error('Usage: measure-rom-save.ts <private-config.json>');
  console.log(JSON.stringify(run(configPath), null, 2));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'Could not measure saves.'}\n`);
  process.exitCode = 1;
}
