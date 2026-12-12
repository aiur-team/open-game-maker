import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, link, readFile, rename, rm, stat, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

import { handheldGameStampSchema } from '@ogm/contracts/handheld';

import { UsageError, type GmCommand } from '../../command.js';
import { firmwareFlag, readFirmware, reportLayout, stageHandheld } from '../../handheld/cli.js';
import { buildLayout, copyLayout, zipLayout } from '../../handheld/layout.js';
import { unpackPak } from '../../handheld/pack.js';
import { validateLayout } from '../../handheld/validate.js';

const USAGE = 'gm export handheld --fw <firmware> --pak <file> [--player <dir> --stamp <file>] --out <root>';

async function pairing(path: string | undefined): Promise<Buffer | undefined> {
  if (!path) return undefined;
  const bytes = await readFile(path);
  try {
    const data = JSON.parse(bytes.toString('utf8')) as unknown;
    if (data && typeof data === 'object' && !Array.isArray(data)) return bytes;
  } catch {
    // Do not include personal pairing contents in the error output.
  }
  throw new Error('The pairing file must contain a JSON object');
}

export const command: GmCommand = {
  name: 'export handheld',
  summary: 'Build a firmware-specific SD-card layout from verified game paks',
  usage:
    '[--fw <firmware>] (--pak <file>… [--player <dir>] [--stamp <file>…] | --from-layout <root>) [--pair <file>] [--out <root>] [--zip <file>]',
  flags: {
    fw: firmwareFlag,
    pak: { type: 'string', multiple: true, help: 'verified .ogmpak (repeat for each game)' },
    player: { type: 'string', help: 'verified extracted Player package for OGM games' },
    stamp: { type: 'string', multiple: true, help: 'one game stamp for each OGM pak, in the same order' },
    'from-layout': { type: 'string', help: 'reuse a verified shareable SD layout' },
    pair: { type: 'string', help: 'personal pairing JSON to copy into the export' },
    out: { type: 'string', help: 'write the checked SD directory here' },
    zip: { type: 'string', help: 'write a checked deterministic ZIP here' },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError('Unexpected positional arguments', USAGE);
    const fw = readFirmware(flags.fw, USAGE);
    const flagPath = (key: string) =>
      typeof flags[key] === 'string' ? resolve(ctx.cwd, flags[key] as string) : undefined;
    const common = flagPath('from-layout');
    const output = flagPath('out');
    const archive = flagPath('zip');
    const player = flagPath('player');
    const paths = (flags.pak ?? []) as string[];
    const stamps = (flags.stamp ?? []) as string[];
    if (common ? paths.length || player || stamps.length : !paths.length) {
      throw new UsageError('Use --from-layout or provide paks with their Player and stamps', USAGE);
    }
    if (!output && !archive) throw new UsageError('Provide --out or --zip', USAGE);
    if (output && archive) {
      const name = relative(output, archive);
      if (!isAbsolute(name) && name !== '..' && !name.startsWith(`..${sep}`))
        throw new UsageError('The ZIP must be outside the SD directory', USAGE);
    }

    const work = await stageHandheld(output ?? archive);
    let zipWork: string | undefined;
    let linkedArchive = false;
    try {
      const pairJson = await pairing(flagPath('pair'));
      const root = join(work, 'sd');
      let files: string[];
      if (common) {
        if (!(await stat(common)).isDirectory()) throw new Error('--from-layout requires an extracted SD directory');
        const problems = await validateLayout(common, fw);
        if (problems.length) return reportLayout(ctx, [], problems);
        files = await copyLayout(common, root, fw, pairJson);
      } else {
        const paks: Parameters<typeof buildLayout>[0]['paks'] = [];
        let nextStamp = 0;
        for (const [index, path] of paths.entries()) {
          const file = resolve(ctx.cwd, path);
          const dir = join(work, `pak-${index}`);
          const manifest = await unpackPak(file, dir);
          if (manifest.kind === 'rom') {
            paks.push({ dir, manifest });
            continue;
          }
          const stampPath = stamps[nextStamp++];
          if (!stampPath) throw new Error(`Missing game stamp for ${manifest.slug}`);
          const stamp = handheldGameStampSchema.parse(JSON.parse(await readFile(resolve(ctx.cwd, stampPath), 'utf8')));
          const digest = createHash('sha256');
          let bytes = 0;
          for await (const chunk of createReadStream(file)) {
            digest.update(chunk);
            bytes += chunk.length;
          }
          if (stamp.pakSha256 !== digest.digest('hex') || stamp.pakSizeBytes !== bytes)
            throw new Error(`Game stamp does not match ${manifest.slug} pak`);
          paks.push({ dir, manifest, stamp });
        }
        if (nextStamp < stamps.length) throw new Error('Too many stamps for the supplied OGM paks');
        ({ files } = await buildLayout({ fw, playerDir: player, paks, pairJson, out: root }));
      }
      const problems = await validateLayout(root, fw);
      if (problems.length) return reportLayout(ctx, files, problems);
      if (archive) {
        zipWork = await stageHandheld(archive);
        const pending = join(zipWork, 'layout.zip');
        await zipLayout(root, pending);
        if (pairJson) await chmod(pending, 0o600);
        const zipProblems = await validateLayout(pending, fw);
        if (zipProblems.length) return reportLayout(ctx, files, zipProblems);
        await link(pending, archive);
        linkedArchive = true;
      }
      if (output) {
        try {
          await rename(root, output);
        } catch (error) {
          if (archive && linkedArchive) await unlink(archive);
          throw error;
        }
      }
      return reportLayout(ctx, files, []);
    } catch (error) {
      return reportLayout(ctx, [], [{ code: 'export', path: '.', detail: (error as Error).message }]);
    } finally {
      await rm(work, { recursive: true, force: true });
      if (zipWork) await rm(zipWork, { recursive: true, force: true });
    }
  },
};
