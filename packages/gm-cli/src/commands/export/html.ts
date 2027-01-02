import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { link, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { gameManifestSchema } from '@ogm/contracts/game';
import { creditsDocumentSchema } from '@ogm/contracts/credits';

import { ZipWriter } from '../../assets-export/zip-write.js';
import { gameFolder } from '../../capture-folders.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { bundleOfflinePage } from '../../offline-export/bundle.js';
import { stageOfflineInputs } from '../../offline-export/inputs.js';
import { refuseSharedLinks } from '../../shared-links.js';
import { command as checkAssets } from '../check/assets.js';

const SINGLE_FILE_BUDGET = 24 * 1024 * 1024;
const ARCHIVE_BUDGET = 300 * 1024 * 1024;
const USAGE = '[--dist <directory>] [--mode personal|shareable] [--out <file>] [--single-file]';

export const command: GmCommand = {
  name: 'export html',
  summary: 'export a built game as an offline browser ZIP',
  usage: USAGE,
  example: 'export html --dist dist --mode shareable --out game.zip',
  flags: {
    dist: { type: 'string', help: 'Built game directory with its artifact asset lock (default: dist)' },
    mode: { type: 'string', help: 'Asset rights boundary (default: shareable)' },
    out: { type: 'string', help: 'New output archive or HTML file' },
    'single-file': { type: 'boolean', help: 'Write a standalone HTML file up to 24 MiB' },
  },
  async run(ctx, args, flags) {
    if (args.length > 0) throw new UsageError('Unexpected positional arguments', `gm export html ${USAGE}`);
    const mode = flags.mode ?? 'shareable';
    if (mode !== 'personal' && mode !== 'shareable')
      throw new UsageError('--mode must be personal or shareable', `gm export html ${USAGE}`);
    const source = gameFolder(ctx.cwd, typeof flags.dist === 'string' ? flags.dist : 'dist', 'dist');
    for (const folder of [ctx.cwd, dirname(existsSync(source) ? realpathSync(source) : source)])
      refuseSharedLinks(folder);
    const stage = await mkdtemp(join(tmpdir(), 'ogm-export-html-'));
    try {
      const { files, buildId: plannedId } = await stageOfflineInputs(source, stage);
      const rights = await checkAssets.run(
        { ...ctx, cwd: stage, inventorySourceRoot: source, json: false, out: () => undefined },
        [],
        { artifact: true, export: mode },
      );
      if (rights !== EXIT.ok) return rights;

      const manifest = gameManifestSchema.parse(JSON.parse(await readFile(join(stage, 'manifest.json'), 'utf8')));
      const credits = await readFile(join(stage, 'credits.json'));
      creditsDocumentSchema.parse(JSON.parse(credits.toString('utf8')));
      const buildId =
        plannedId ||
        createHash('sha256')
          .update(await readFile(join(stage, 'index.html')))
          .update(JSON.stringify(files))
          .digest('hex')
          .slice(0, 12);
      const gameId = manifest.id;
      const html = Buffer.from(
        await bundleOfflinePage(stage, { gameId, buildId, title: manifest.title ?? gameId }, files),
      );
      const single = flags['single-file'] === true;
      if (single && html.length > SINGLE_FILE_BUDGET) throw new Error('The single-file export exceeds 24 MiB');
      if (html.length + credits.length > ARCHIVE_BUDGET) throw new Error('The offline web ZIP exceeds 300 MiB');
      const safeName = `${gameId}-${buildId}`.replace(/[^a-zA-Z0-9_.-]/gu, '_');
      const standard = `${safeName}.${single ? 'html' : 'zip'}`;
      const output = gameFolder(ctx.cwd, typeof flags.out === 'string' ? flags.out : standard, standard);
      await mkdir(dirname(output), { recursive: true });
      const publishing = await mkdtemp(join(dirname(output), '.ogm-export-'));
      try {
        const archive = join(publishing, single ? 'play.html' : 'game.zip');
        let bytes: number;
        if (single) {
          await writeFile(archive, html, { flag: 'wx' });
          bytes = html.length;
        } else {
          const zip = await ZipWriter.create(archive);
          try {
            await zip.addBuffer('index.html', html);
            await zip.addBuffer('credits.json', credits);
            await zip.addBuffer(
              'offline-export.json',
              Buffer.from(
                `${JSON.stringify({ version: 1, gameId, buildId, entry: 'index.html', files: ['credits.json', 'offline-export.json'] })}\n`,
              ),
            );
            await zip.close();
          } catch (error) {
            await zip.abort();
            throw error;
          }
          bytes = (await stat(archive)).size;
          if (bytes > ARCHIVE_BUDGET) throw new Error('The offline web ZIP exceeds 300 MiB');
        }
        await link(archive, output);
        ctx.out(
          ctx.json ? JSON.stringify({ path: output, bytes, gameId, buildId, mode }) : `${output} (${bytes} bytes)`,
        );
      } finally {
        await rm(publishing, { recursive: true, force: true });
      }
      return EXIT.ok;
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  },
};
