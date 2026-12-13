import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import sharp from 'sharp';

import {
  playerVersionSchema,
  type HandheldFirmware,
  type HandheldGameStamp,
  type OgmPakManifest,
} from '@ogm/contracts/handheld';

import { ZipWriter } from '../assets-export/zip-write.js';

type FirmwareLayout = {
  launcherDir: string;
  iconPx: number | null;
  romDir: string;
  saveDir: string;
  saveExtension: 'srm' | 'sav';
  boxArtDir?: string;
};

// Firmware references: spruce v4.7.0, Onion v4.5-dev, Allium v1.0.3 and MinUI 20251127 (HX-21).
export const FIRMWARE_LAYOUTS = {
  spruce: {
    launcherDir: 'App/OGM',
    iconPx: 70,
    romDir: 'Roms/GBA',
    saveDir: 'Saves/saves/arqGBA',
    saveExtension: 'srm',
    boxArtDir: 'Roms/GBA/Imgs',
  },
  onion: {
    launcherDir: 'App/OGM',
    iconPx: 70,
    romDir: 'Roms/GBA',
    saveDir: 'Saves/CurrentProfile/saves/gpSP',
    saveExtension: 'srm',
    boxArtDir: 'Roms/GBA/Imgs',
  },
  allium: {
    launcherDir: 'Apps/OGM.pak',
    iconPx: 64,
    romDir: 'Roms/GBA',
    saveDir: 'Saves/CurrentProfile/saves/gpSP',
    saveExtension: 'srm',
  },
  minui: {
    launcherDir: 'Tools/miyoomini/OGM.pak',
    iconPx: null,
    romDir: 'Roms/Game Boy Advance (GBA)',
    saveDir: 'Saves/GBA',
    saveExtension: 'sav',
  },
} satisfies Record<HandheldFirmware, FirmwareLayout>;

export const SD_MANIFEST = 'OGM/.ogm-sd.json';
export const PAIR_FILE = 'OGM/pair.json';
export const GBA_SRAM_BYTES = 32_768;

type LayoutPak = { dir: string; manifest: OgmPakManifest; stamp?: HandheldGameStamp };

export type SdManifest = {
  v: 1;
  fw: HandheldFirmware;
  files: Record<string, { sha256: string; size: number }>;
};

const unsafeFatCharacter = /[^\x20-\x7E]|[:*?"<>|\\]/u;
const reservedFatName = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu;

export function isFatPath(path: string): boolean {
  return path
    .split('/')
    .every(
      (part) =>
        part.length > 0 &&
        part.length <= 255 &&
        !unsafeFatCharacter.test(part) &&
        !/[. ]$/u.test(part) &&
        !reservedFatName.test(part),
    );
}

function romTitle(title: string, slug: string): string {
  const name = title
    .normalize('NFKD')
    .replace(/\p{Mark}/gu, '')
    .replace(/[^\x20-\x7E]|[:*?"<>|/\\]/gu, '-')
    .slice(0, 64)
    .trim()
    .replace(/[. ]+$/u, '');
  return name && isFatPath(name) ? name : slug;
}

export async function listLayoutFiles(root: string, prefix = ''): Promise<string[]> {
  const paths: string[] = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = posix.join(prefix, entry.name);
    if (entry.isDirectory()) paths.push(...(await listLayoutFiles(root, path)));
    else if (entry.isFile()) paths.push(path);
    else throw new Error(`Unsupported SD entry: ${path}`);
  }
  return paths.sort();
}

export async function sdManifest(root: string, fw: HandheldFirmware): Promise<SdManifest> {
  const files: SdManifest['files'] = Object.create(null);
  for (const path of await listLayoutFiles(root)) {
    if (path === SD_MANIFEST) continue;
    const hash = createHash('sha256');
    let size = 0;
    for await (const chunk of createReadStream(join(root, path))) {
      hash.update(chunk);
      size += chunk.length;
    }
    files[path] = { sha256: hash.digest('hex'), size };
  }
  return { v: 1, fw, files };
}

async function copyEntry(source: string, path: string, mode?: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await copyFile(source, path, constants.COPYFILE_EXCL);
  if (mode !== undefined) await chmod(path, mode);
}

async function writeEntry(path: string, contents: string | Uint8Array, mode?: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents, { flag: 'wx', mode });
}

export async function installPlayer(fw: HandheldFirmware, player: string, out: string): Promise<string> {
  const layout: FirmwareLayout = FIRMWARE_LAYOUTS[fw];
  const packaged = await stat(join(player, 'runtime')).then(
    (value) => value.isDirectory(),
    (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return false;
    },
  );
  const runtimes = join(player, packaged ? 'runtime' : 'OGM/runtime');
  const versions = (await readdir(runtimes, { withFileTypes: true })).filter(
    (entry) => entry.isDirectory() && playerVersionSchema.safeParse(entry.name).success,
  );
  if (versions.length !== 1) throw new Error('The Player package must contain one versioned runtime');
  const version = versions[0]!.name;
  const runtime = join(runtimes, version);
  const shell = join(player, packaged ? 'shell' : 'App/OGM');
  const launcher = join(out, layout.launcherDir);
  await copyEntry(join(shell, 'launch.sh'), join(launcher, 'launch.sh'), 0o755);
  if (layout.iconPx !== null) {
    const config = JSON.parse(await readFile(join(shell, 'config.json'), 'utf8'));
    const icon = await sharp(join(shell, 'icon.png'))
      .resize(layout.iconPx, layout.iconPx, { fit: 'contain', background: '#0000' })
      .png()
      .toBuffer();
    await writeEntry(join(launcher, 'icon.png'), icon);
    await writeEntry(
      join(launcher, 'config.json'),
      `${JSON.stringify(
        {
          ...config,
          icon: 'icon.png',
          ...(fw === 'spruce' ? { hideInSimpleMode: false } : {}),
          ...(fw === 'allium' ? { launch: 'launch.sh' } : {}),
        },
        null,
        2,
      )}\n`,
    );
  }
  const installedRuntime = join(out, 'OGM/runtime', version);
  for (const path of await listLayoutFiles(runtime)) {
    await copyEntry(
      join(runtime, path),
      join(installedRuntime, path),
      path === 'run.sh' || path === 'bin/ogmrt' ? 0o755 : undefined,
    );
  }
  await writeEntry(join(out, 'OGM/runtime/current'), `${version}\n`);
  return version;
}

/** Build into an empty staging directory using payloads verified and unpacked by the shared pak reader. */
export async function buildLayout(options: {
  fw: HandheldFirmware;
  playerDir?: string;
  paks: LayoutPak[];
  pairJson?: Uint8Array;
  out: string;
}): Promise<{ files: string[] }> {
  const { fw, playerDir, paks, pairJson, out } = options;
  const layout: FirmwareLayout = FIRMWARE_LAYOUTS[fw];
  if (paks.length === 0) throw new Error('At least one pak is required');
  if (paks.some(({ manifest }) => manifest.kind === 'ogm')) {
    if (!playerDir) throw new Error('An OGM game needs a Player package');
    await installPlayer(fw, playerDir, out);
  }
  for (const { dir, manifest, stamp } of paks) {
    if (manifest.kind === 'rom') {
      const title = romTitle(manifest.title, manifest.slug);
      const rom = manifest.rom.file;
      const save = `${rom.slice(0, -4)}.srm`;
      await copyEntry(join(dir, rom), join(out, layout.romDir, `${title}.gba`));
      await copyEntry(join(dir, save), join(out, layout.saveDir, `${title}.${layout.saveExtension}`));
      if (layout.boxArtDir) {
        const icon = await sharp(join(dir, manifest.icon)).resize({ height: 250 }).png().toBuffer();
        await writeEntry(join(out, layout.boxArtDir, `${title}.png`), icon);
      }
      continue;
    }
    if (!stamp || stamp.kind !== manifest.kind || stamp.slug !== manifest.slug)
      throw new Error(`Missing or mismatched stamp for ${manifest.slug}`);
    const game = join(out, 'OGM/games', manifest.slug);
    const installed = join(game, stamp.buildId);
    for (const path of await listLayoutFiles(dir)) await copyEntry(join(dir, path), join(installed, path));
    await writeEntry(join(installed, 'game.json'), `${JSON.stringify(stamp, null, 2)}\n`);
    await writeEntry(join(game, 'current'), `${stamp.buildId}\n`);
  }
  return { files: await finishLayout(out, fw, pairJson) };
}

export async function finishLayout(out: string, fw: HandheldFirmware, pairJson?: Uint8Array): Promise<string[]> {
  if (pairJson) await writeEntry(join(out, PAIR_FILE), pairJson, 0o600);
  const manifest = await sdManifest(out, fw);
  await writeEntry(join(out, SD_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  return [...Object.keys(manifest.files), SD_MANIFEST].sort();
}

/** Copy a verified shareable layout into a private staging root while rebuilding its inventory. */
export async function copyLayout(
  from: string,
  out: string,
  fw: HandheldFirmware,
  pairJson?: Uint8Array,
): Promise<string[]> {
  const files = await listLayoutFiles(from);
  if (files.includes(PAIR_FILE)) throw new Error('The source layout already contains pairing data');
  for (const path of files) {
    if (path !== SD_MANIFEST) await copyEntry(join(from, path), join(out, path));
  }
  return finishLayout(out, fw, pairJson);
}

export async function zipLayout(root: string, archive: string): Promise<void> {
  const zip = await ZipWriter.create(archive);
  try {
    for (const path of await listLayoutFiles(root)) {
      const source = join(root, path);
      const { mode } = await stat(source);
      const permissions = path === PAIR_FILE ? 0o600 : mode & 0o111 ? 0o755 : 0o644;
      await zip.addFile(path, source, 0o100000 | permissions);
    }
    await zip.close();
  } catch (error) {
    await zip.abort();
    throw error;
  }
}
