import { createHash } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

import type { ShimStageFileV1, ShimStageV1 } from '../shim-core/stage.js';
import { replaceOnce } from '../shim-core/stage-patch.js';
import {
  emscriptenRuntimeConfigV1Schema,
  emscriptenFiles,
  PREBUILT_MAX_PAYLOAD_BYTES,
  type EmscriptenRuntimeConfigV1,
} from './config.js';

/** C sources and CMake profile shipped with the SDK's Node stage. */
export const emscriptenNativeDir = fileURLToPath(new URL('./native/', import.meta.url));

/** Digest the sorted artifact-relative path and byte hash pairs, independently of host paths. */
export function emscriptenArtifactDigest(files: readonly ShimStageFileV1[]): string {
  const entries = files.map(({ path, sha256 }) => `${sha256}  ${path}\n`).sort();
  return createHash('sha256').update(entries.join('')).digest('hex');
}

export const emscriptenStage: ShimStageV1<EmscriptenRuntimeConfigV1> = {
  family: 'emscripten',
  protocolVersion: 1,
  async stage(raw, pins) {
    const config = emscriptenRuntimeConfigV1Schema.parse(raw);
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
      const payloadFiles = new Set(
        config.runtime?.kind === 'prebuilt' ? config.runtime.payloads.map(({ file }) => file) : [],
      );
      let remainingPayloadBytes = PREBUILT_MAX_PAYLOAD_BYTES;
      for (const { path, sha256 } of entries) {
        const input = join(source, path);
        await requirePlainFile(input);
        if (payloadFiles.has(path)) {
          remainingPayloadBytes -= (await lstat(input)).size;
          if (remainingPayloadBytes < 0) throw new Error('Prebuilt payloads exceed the byte limit');
        }
        const target = join(scratch, path);
        await mkdir(dirname(target), { recursive: true });
        await verifyFile(input, path, sha256, target);
      }
      const outputs = await patchPrebuilt(config, scratch, entries);
      try {
        await rename(scratch, output);
      } catch (error) {
        if (!isExistingOutput(error)) throw error;
        // A repeated or concurrent identical stage is safe. Preserve any other contents.
        await requirePlainDirectory(output);
        const contents = await readdir(output, { recursive: true, withFileTypes: true });
        if (
          contents.some((entry) => entry.isSymbolicLink()) ||
          contents.filter((entry) => !entry.isDirectory()).length !== outputs.length
        ) {
          throw new Error(`Emscripten output directory is already populated: ${outputDir}`, { cause: error });
        }
        for (const { path, sha256 } of outputs) {
          const target = join(output, path);
          await requirePlainFile(target);
          await verifyFile(target, path, sha256);
        }
      }
      return {
        upstreamVersion: config.sourceRevision,
        outputs: outputs.map(({ path, sha256 }) => ({ path: `${outputDir}/${path}`, sha256 })),
      };
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  },
};

async function patchPrebuilt(config: EmscriptenRuntimeConfigV1, scratch: string, entries: ShimStageFileV1[]) {
  if (config.runtime?.kind !== 'prebuilt') return entries;
  const { glue, patches } = config.runtime;
  const path = join(scratch, glue);
  if ((await lstat(path)).size > 16 * 1024 * 1024) throw new Error('Emscripten glue exceeds the stage size limit');
  if (!patches.length) return entries;
  let text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(path));
  for (const patch of patches) text = replaceOnce(text, patch.anchor, patch.replacement, patch.what);
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.byteLength > 16 * 1024 * 1024) throw new Error('Emscripten glue exceeds the stage size limit');
  await writeFile(path, bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return entries.map((entry) => (entry.path === glue ? { path: glue, sha256 } : entry));
}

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
