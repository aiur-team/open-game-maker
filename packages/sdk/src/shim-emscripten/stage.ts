import { createHash } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

import type { ShimStageFileV1, ShimStageV1 } from '../shim-core/stage.js';
import { emscriptenConfigV1Schema, emscriptenFiles, type EmscriptenConfigV1 } from './config.js';

/** C sources and CMake profile shipped with the SDK's Node stage. */
export const emscriptenNativeDir = fileURLToPath(new URL('./native/', import.meta.url));

/** Digest the sorted artifact-relative path and byte hash pairs, independently of host paths. */
export function emscriptenArtifactDigest(files: readonly ShimStageFileV1[]): string {
  const entries = files.map(({ path, sha256 }) => `${sha256}  ${path}\n`).sort();
  return createHash('sha256').update(entries.join('')).digest('hex');
}

export const emscriptenStage: ShimStageV1<EmscriptenConfigV1> = {
  family: 'emscripten',
  protocolVersion: 1,
  async stage(raw, pins) {
    const config = emscriptenConfigV1Schema.parse(raw);
    const { sourceDir, publicDir } = config.stage;
    const outputDir = `${publicDir}/${config.mount}`;
    if (config.sourceRevision !== pins.upstreamVersion)
      throw new Error('Emscripten upstream revision does not match its pin');
    const files = emscriptenFiles(config);
    const byPath = new Map(pins.inputs.map(({ path, sha256 }) => [path, sha256]));
    const entries = files.map((path) => {
      const sha256 = byPath.get(`${sourceDir}/${path}`);
      if (sha256 === undefined || !/^[a-f0-9]{64}$/u.test(sha256)) throw new Error(`Missing or invalid pin: ${path}`);
      return { path, sha256 };
    });
    if (pins.inputs.length !== files.length || emscriptenArtifactDigest(entries) !== config.artifactSha256) {
      throw new Error('Emscripten artifact pin does not match the configured files');
    }

    const root = await realpath(process.cwd());
    const source = join(root, sourceDir);
    const output = join(root, outputDir);
    await requirePlainDirectory(source);
    await ensurePlainDirectory(root, dirname(outputDir));
    const scratch = await mkdtemp(join(dirname(output), '.emscripten-stage-'));
    try {
      for (const { path, sha256 } of entries) {
        const input = join(source, path);
        await requirePlainFile(input);
        const target = join(scratch, path);
        await mkdir(dirname(target), { recursive: true });
        await verifyFile(input, path, sha256, target);
      }
      try {
        await rename(scratch, output);
      } catch (error) {
        if (!isExistingOutput(error)) throw error;
        // A repeated or concurrent identical stage is safe. Preserve any other contents.
        await requirePlainDirectory(output);
        const contents = await readdir(output, { recursive: true, withFileTypes: true });
        if (
          contents.some((entry) => entry.isSymbolicLink()) ||
          contents.filter((entry) => !entry.isDirectory()).length !== entries.length
        ) {
          throw new Error(`Emscripten output directory is already populated: ${outputDir}`, { cause: error });
        }
        for (const { path, sha256 } of entries) {
          const target = join(output, path);
          await requirePlainFile(target);
          await verifyFile(target, path, sha256);
        }
      }
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
    return {
      upstreamVersion: config.sourceRevision,
      outputs: entries.map(({ path, sha256 }) => ({ path: `${outputDir}/${path}`, sha256 })),
    };
  },
};

async function requirePlainDirectory(path: string) {
  if ((await realpath(path)) !== path || !(await lstat(path)).isDirectory()) {
    throw new Error(`Emscripten stage requires a plain directory: ${path}`);
  }
}

async function ensurePlainDirectory(root: string, relative: string) {
  if (relative === '.') return;
  let current = root;
  for (const component of relative.split('/')) {
    current = join(current, component);
    try {
      await mkdir(current);
    } catch (error) {
      if (!isExistingOutput(error)) throw error;
    }
    await requirePlainDirectory(current);
  }
}

async function requirePlainFile(path: string) {
  if ((await realpath(path)) !== path || !(await lstat(path)).isFile()) {
    throw new Error(`Emscripten stage requires a regular file: ${path}`);
  }
}

const wasmHeader = Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);

async function verifyFile(input: string, path: string, expected: string, target?: string) {
  const hash = createHash('sha256');
  let header = Buffer.alloc(0);
  const handle = await open(input, constants.O_RDONLY | constants.O_NOFOLLOW);
  const source = handle.createReadStream();
  function inspect(chunk: Buffer) {
    hash.update(chunk);
    if (path.endsWith('.wasm') && header.length < wasmHeader.length) {
      header = Buffer.concat([header, chunk.subarray(0, wasmHeader.length - header.length)]);
    }
  }
  if (target) {
    const verifier = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        inspect(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(source, verifier, createWriteStream(target, { flags: 'wx' }));
  } else {
    for await (const chunk of source) inspect(chunk as Buffer);
  }
  if (hash.digest('hex') !== expected) throw new Error(`Emscripten file digest does not match: ${path}`);
  if (path.endsWith('.wasm') && !wasmHeader.equals(header)) throw new Error(`Invalid WebAssembly header: ${path}`);
}

function isExistingOutput(error: unknown): boolean {
  return error instanceof Error && 'code' in error && (error.code === 'EEXIST' || error.code === 'ENOTEMPTY');
}
