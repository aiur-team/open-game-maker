import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join, posix } from 'node:path';
import type { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { z } from 'zod';

import { PairJsonSchema } from '@ogm/contracts/devices';
import {
  handheldFirmwareSchema,
  handheldGameStampSchema,
  MINI_PAK_HARD_MAX_BYTES,
  ogmPakManifestSchema,
  playerVersionSchema,
  type HandheldFirmware,
} from '@ogm/contracts/handheld';

import { ZipReader } from '../assets-export/zip-read.js';
import { FIRMWARE_LAYOUTS, GBA_SRAM_BYTES, PAIR_FILE, SD_MANIFEST, isFatPath, listLayoutFiles } from './layout.js';

export type LayoutProblem = { code: string; path: string; detail: string };

type FileInfo = { size: number; mode?: number; crc?: number; stream: () => Promise<Readable> | Readable };

const FAT_BYTES = 0xffffffff;
const METADATA_BYTES = 8 * 1024 * 1024;
const inventoryFile = z.strictObject({
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  size: z.number().int().nonnegative(),
});
const sdManifestSchema = z.strictObject({
  v: z.literal(1),
  fw: handheldFirmwareSchema,
  files: z.record(z.string(), inventoryFile),
});
const runtimeManifestSchema = z.looseObject({
  v: z.literal(1),
  version: playerVersionSchema,
  target: z.literal('miyoo-mini'),
  files: z.record(z.string(), inventoryFile),
});

async function metadata(file: FileInfo | undefined, limit = METADATA_BYTES): Promise<Buffer> {
  if (!file) throw new Error('missing file');
  if (file.size > limit) throw new Error('metadata exceeds its size limit');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of (await file.stream()) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new Error('metadata exceeds its size limit');
    chunks.push(chunk);
  }
  if (size !== file.size) throw new Error('metadata size differs from the archive entry');
  const bytes = Buffer.concat(chunks);
  if (file.crc !== undefined && crc32(bytes) !== file.crc) throw new Error('ZIP entry checksum differs');
  return bytes;
}

async function json(file: FileInfo | undefined): Promise<unknown> {
  return JSON.parse((await metadata(file)).toString('utf8')) as unknown;
}

async function inspectFile(file: FileInfo): Promise<{ sha256: string; header: Buffer }> {
  const hash = createHash('sha256');
  const header = Buffer.alloc(Math.min(file.size, 24));
  let size = 0;
  let crc = 0;
  for await (const chunk of (await file.stream()) as AsyncIterable<Buffer>) {
    if (size < header.length) chunk.copy(header, size, 0, header.length - size);
    size += chunk.length;
    if (size > file.size) throw new Error('entry expands beyond its stated size');
    hash.update(chunk);
    if (file.crc !== undefined) crc = crc32(chunk, crc);
  }
  if (size !== file.size) throw new Error('entry is shorter than its stated size');
  if (file.crc !== undefined && crc !== file.crc) throw new Error('ZIP entry checksum differs');
  return { sha256: hash.digest('hex'), header };
}

function recordFatPath(path: string, claimed: Map<string, string>): boolean {
  if (!isFatPath(path)) return false;
  const parts = path.split('/');
  for (let length = 1; length <= parts.length; length++) {
    const prefix = parts.slice(0, length).join('/');
    const name = length < parts.length ? `${prefix}/` : prefix;
    const key = prefix.toLowerCase();
    const previous = claimed.get(key);
    if (previous !== undefined && previous !== name) return false;
    claimed.set(key, name);
  }
  return true;
}

/** Validate either an extracted SD tree or the same tree in its distributed ZIP. */
export async function validateLayout(rootOrZip: string, fw: HandheldFirmware): Promise<LayoutProblem[]> {
  const layout = FIRMWARE_LAYOUTS[fw];
  const found: LayoutProblem[] = [];
  const problem = (code: string, path: string, detail: string) => found.push({ code, path, detail });
  const files = new Map<string, FileInfo>();
  let zip: ZipReader | undefined;
  try {
    if ((await stat(rootOrZip)).isDirectory()) {
      for (const path of await listLayoutFiles(rootOrZip)) {
        const source = join(rootOrZip, path);
        const { mode, size } = await stat(source);
        files.set(path, { mode, size, stream: () => createReadStream(source) });
      }
    } else {
      zip = await ZipReader.open(rootOrZip);
      const reader = zip;
      for (const entry of reader.entries) {
        if (files.has(entry.name)) problem('fat-name', entry.name, 'duplicate archive entry');
        const type = (entry.mode ?? 0) & 0o170000;
        if (type !== 0 && type !== 0o100000) problem('entry-type', entry.name, 'only regular files are supported');
        files.set(entry.name, {
          size: entry.size,
          mode: entry.mode,
          crc: entry.crc,
          stream: () => reader.stream(entry),
        });
      }
    }

    const claimed = new Map<string, string>();
    let total = 0;
    for (const [path, file] of files) {
      if (!recordFatPath(path, claimed)) problem('fat-name', path, 'invalid or case-colliding FAT name');
      total += file.size;
      if (file.size > FAT_BYTES) problem('fat-size', path, 'file exceeds the FAT limit');
    }
    if (total > FAT_BYTES) {
      problem('budget', '.', 'total SD layout exceeds 4 GiB');
      return found;
    }

    const inspected = new Map<string, Awaited<ReturnType<typeof inspectFile>>>();
    for (const [path, file] of files) {
      if (path !== SD_MANIFEST) inspected.set(path, await inspectFile(file));
      if (path.endsWith('.sh') || path.endsWith('/config.json')) {
        const text = (await metadata(file)).toString('utf8');
        if (text.includes('\r\n')) problem('crlf', path, 'expected LF line endings');
      }
    }

    const launcher = `${layout.launcherDir}/launch.sh`;
    const hasPlayer = [...files.keys()].some(
      (path) => path.startsWith('OGM/runtime/') || path.startsWith(`${layout.launcherDir}/`),
    );
    const gameSlugs = new Set([...files.keys()].flatMap((path) => /^OGM\/games\/([^/]+)\//u.exec(path)?.[1] ?? []));
    if (hasPlayer || gameSlugs.size > 0) {
      const settings = `${layout.launcherDir}/config.json`;
      const versionPath = 'OGM/runtime/current';
      const version = files.has(versionPath)
        ? (await metadata(files.get(versionPath), 64)).toString('utf8').trim()
        : '';
      if (!playerVersionSchema.safeParse(version).success)
        problem('current', versionPath, 'expected a Player release version');
      const runtime = `OGM/runtime/${version}`;
      for (const path of [launcher, `${runtime}/run.sh`, `${runtime}/bin/ogmrt`]) {
        if (!((files.get(path)?.mode ?? 0) & 0o111)) problem('exec-bit', path, 'missing executable mode');
      }
      const script = files.has(launcher) ? (await metadata(files.get(launcher))).toString('utf8') : '';
      if (!script.startsWith('#!/bin/sh\n')) problem('shebang', launcher, 'expected a POSIX shell launcher');
      if (!script.includes('OGM_ROOT=')) problem('ogm-root', launcher, 'launcher must set OGM_ROOT');
      const elf = inspected.get(`${runtime}/bin/ogmrt`)?.header;
      if (
        !elf ||
        elf.length < 20 ||
        elf.readUInt32BE(0) !== 0x7f454c46 ||
        elf[4] !== 1 ||
        elf[5] !== 1 ||
        elf.readUInt16LE(18) !== 0x28
      ) {
        problem('elf', `${runtime}/bin/ogmrt`, 'expected a 32-bit little-endian ARM ELF');
      }
      const runtimeManifest = `${runtime}/runtime.json`;
      if (files.has(runtimeManifest)) {
        try {
          const descriptor = runtimeManifestSchema.parse(await json(files.get(runtimeManifest)));
          if (descriptor.version !== version) problem('current', versionPath, 'runtime version disagrees with current');
          const prefix = `${runtime}/`;
          const payloads = [...files.keys()].filter((path) => path.startsWith(prefix) && path !== runtimeManifest);
          const declared = Object.keys(descriptor.files).map((path) => `${prefix}${path}`);
          for (const path of new Set([...payloads, ...declared])) {
            const file = descriptor.files[path.slice(prefix.length)];
            if (!file || file.size !== files.get(path)?.size || file.sha256 !== inspected.get(path)?.sha256) {
              problem('runtime-sha', path, 'file differs from the Player runtime inventory');
            }
          }
        } catch (error) {
          problem('runtime-sha', runtimeManifest, (error as Error).message);
        }
      } else if (!files.has(`${runtime}/manifest.json`)) {
        problem('current', versionPath, 'runtime manifest is missing');
      }
      if (layout.iconPx !== null) {
        try {
          const config = z
            .looseObject({ label: z.string().min(1), launch: z.string().min(1) })
            .parse(await json(files.get(settings)));
          if (config.launch !== 'launch.sh' || !files.has(launcher)) {
            throw new Error('launcher must target the installed launch.sh');
          }
        } catch (error) {
          problem('config', settings, (error as Error).message);
        }
        const icon = `${layout.launcherDir}/icon.png`;
        if (!pngHasSize(inspected.get(icon)?.header, layout.iconPx, layout.iconPx)) {
          problem('icon', icon, `expected a ${layout.iconPx}×${layout.iconPx} PNG`);
        }
      }
    } else if (![...files.keys()].some((path) => path.endsWith('.gba') && posix.dirname(path) === layout.romDir)) {
      problem('content', '.', 'expected a Player installation or a ROM in the firmware GBA folder');
    }

    for (const slug of gameSlugs) {
      const current = `OGM/games/${slug}/current`;
      const version = files.has(current) ? (await metadata(files.get(current), 200)).toString('utf8').trim() : '';
      if (!isFatPath(version) || version.includes('/') || !files.has(`OGM/games/${slug}/${version}/ogmpak.json`)) {
        problem('current', current, 'current must name an installed build');
      }
    }
    for (const path of files.keys()) {
      const pak = /^OGM\/games\/([^/]+)\/([^/]+)\/ogmpak\.json$/u.exec(path);
      if (pak) {
        const dir = posix.dirname(path);
        const [, slug, build] = pak;
        const stampPath = `${dir}/game.json`;
        let size = 0;
        for (const [name, file] of files) {
          if (name.startsWith(`${dir}/`) && name !== path && name !== stampPath) size += file.size;
        }
        if (size > MINI_PAK_HARD_MAX_BYTES) problem('budget', dir, 'build exceeds the 30 MiB payload limit');
        try {
          const manifest = ogmPakManifestSchema.parse(await json(files.get(path)));
          const stamp = handheldGameStampSchema.parse(await json(files.get(stampPath)));
          if (
            manifest.kind !== 'ogm' ||
            stamp.kind !== 'ogm' ||
            manifest.slug !== slug ||
            stamp.slug !== slug ||
            stamp.buildId !== build
          ) {
            problem('pak-sha', path, 'manifest, stamp and installed path disagree');
          }
          for (const [name, recorded] of Object.entries(manifest.files)) {
            const installed = `${dir}/${name}`;
            if (files.get(installed)?.size !== recorded.size || inspected.get(installed)?.sha256 !== recorded.sha256) {
              problem('pak-sha', installed, 'file differs from the pak manifest');
            }
          }
        } catch (error) {
          problem('pak-sha', path, (error as Error).message);
        }
      }
      if (!path.endsWith('.gba')) continue;
      if (posix.dirname(path) !== layout.romDir) problem('rom', path, 'ROM must use the firmware GBA folder');
      const title = posix.basename(path, '.gba');
      const save = `${layout.saveDir}/${title}.${layout.saveExtension}`;
      if (files.get(save)?.size !== GBA_SRAM_BYTES) problem('rom', save, 'expected a 32 KiB raw GBA save');
      if ('boxArtDir' in layout) {
        const boxArt = `${layout.boxArtDir}/${title}.png`;
        if (!pngHasSize(inspected.get(boxArt)?.header, undefined, 250))
          problem('rom', boxArt, 'expected 250 px tall PNG box art');
      }
    }

    if (files.has(PAIR_FILE)) {
      try {
        PairJsonSchema.parse(await json(files.get(PAIR_FILE)));
      } catch {
        problem('pair', PAIR_FILE, 'expected a valid Player pairing document');
      }
    }
    try {
      const manifest = sdManifestSchema.parse(await json(files.get(SD_MANIFEST)));
      if (manifest.fw !== fw) problem('manifest', SD_MANIFEST, 'wrong firmware');
      for (const path of new Set([...inspected.keys(), ...Object.keys(manifest.files)])) {
        const recorded = manifest.files[path];
        if (!recorded || recorded.size !== files.get(path)?.size || recorded.sha256 !== inspected.get(path)?.sha256) {
          problem('manifest', path, 'file differs from the SD inventory');
        }
      }
    } catch (error) {
      problem('manifest', SD_MANIFEST, (error as Error).message);
    }
    return found;
  } catch (error) {
    problem('source', '.', (error as Error).message);
    return found;
  } finally {
    await zip?.close();
  }
}

function pngHasSize(bytes: Buffer | undefined, width: number | undefined, height: number): boolean {
  return (
    bytes?.length === 24 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.toString('ascii', 12, 16) === 'IHDR' &&
    (width === undefined || bytes.readUInt32BE(16) === width) &&
    bytes.readUInt32BE(20) === height
  );
}
