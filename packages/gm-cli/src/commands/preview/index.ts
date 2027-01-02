import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { UI_LIBRARY_LOCK_FILE, UI_LIBRARY_PREVIEW_LOCK_FILE, uiLibraryPathSchema } from '@ogm/contracts';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { readLock } from '../../lock.js';
import { gameDir } from '../../outbox.js';
import { scanReferences, unlisted } from '../../references.js';
import {
  assertForkBuildOutput,
  assertForkRevision,
  assertRegularBuildFiles,
  buildForkSnapshot,
  ensureForkDirectory,
  forkBuildRecipe,
  hasForkMetadataFile,
  readGamePackage,
} from '../../fork-build.js';
import { previewGame, previewWorkspaceRoot } from '../../preview-game.js';
import { publishBuildArgs } from '../../publish-build-args.js';
import { sandboxPath, trustedExecutable } from '../../publish-sandbox.js';
import { stageGameManifest } from '../../stage-game-manifest.js';
import { tellUndeclaredPlay } from '../../undeclared-play.js';

export const command: GmCommand = {
  name: 'preview',
  summary: 'build the current workspace for creator review without publishing',
  usage: '[--ticket <number>] [--branch <id>] [--game <slug>]',
  flags: {
    ticket: { type: 'string', help: 'ticket receiving the verdict (defaults to the current agent ticket)' },
    branch: { type: 'string', help: 'game branch receiving the preview (defaults to main)' },
    game: { type: 'string', help: 'registered slug for a standalone game (when no scoped token is available)' },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError('gm preview takes no positional arguments', 'gm help preview');
    const root = previewWorkspaceRoot(ctx.cwd, ctx.env ?? {});
    const path = sandboxPath([root], ctx.env?.PATH ?? '/usr/bin:/bin');
    const hostGit = trustedExecutable('git', [root], path);
    const hostTar = trustedExecutable('tar', [root], path);
    const branch = spawnSync(hostGit, ['-C', root, 'branch', '--show-current'], {
      encoding: 'utf8',
      env: { PATH: path },
    }).stdout.trim();
    const branchTicket = /^aiur\/(\d+)(?:-|$)/u.exec(branch)?.[1];
    const ticket = typeof flags.ticket === 'string' ? flags.ticket : String(ctx.config.aiurIssue ?? branchTicket ?? '');
    if (!/^[1-9]\d{0,15}$/u.test(ticket)) throw new UsageError('no valid ticket', 'gm preview --ticket <number>');
    const branchId = typeof flags.branch === 'string' ? flags.branch : 'main';
    if (!/^[A-Za-z0-9_-]{1,200}$/u.test(branchId))
      throw new UsageError('invalid game branch', 'gm preview --branch <id>');
    const previewFile = join(root, '.gm', 'context', 'preview.json');
    const scoped = existsSync(previewFile)
      ? (JSON.parse(readFileSync(previewFile, 'utf8')) as { token?: string })
      : null;
    const workerUpload = scoped?.token ? { token: scoped.token } : null;
    if (!workerUpload && !ctx.blobApi)
      throw new UsageError('no daemon upload configuration', 'run inside a configured worker workspace');
    const rootRecipe = forkBuildRecipe(root, root);
    let game = gameDir(ctx.cwd, root);
    const isGame = (dir: string) =>
      existsSync(join(dir, 'package.json')) &&
      ((dir === root && rootRecipe) ||
        existsSync(join(dir, 'gm.manifest.json')) ||
        existsSync(join(dir, 'manifest.json')));
    if (game === root && !rootRecipe && ctx.cwd !== root) {
      let candidate = ctx.cwd;
      while (candidate !== root && candidate.startsWith(`${root}/`)) {
        if (isGame(candidate)) {
          game = candidate;
          break;
        }
        candidate = dirname(candidate);
      }
    }
    const games = join(root, 'games');
    if (game === root && !isGame(game) && existsSync(games)) {
      const candidates = readdirSync(games, { withFileTypes: true }).filter(
        (entry) => entry.isDirectory() && isGame(join(games, entry.name)),
      );
      if (candidates.length === 1) game = join(games, candidates[0]!.name);
    }
    if (!isGame(game)) throw new UsageError('not inside a game folder', 'run gm preview from the game folder');
    const slug = previewGame(root, game, workerUpload?.token, typeof flags.game === 'string' ? flags.game : undefined);
    const git = spawnSync(hostGit, ['-C', root, 'rev-parse', '--verify', 'HEAD'], {
      encoding: 'utf8',
      env: { PATH: path },
    });
    const sha = git.stdout.trim();
    if (git.status !== 0 || !/^[0-9a-f]{40}$/u.test(sha)) throw new CommandError('cannot resolve workspace HEAD');
    if (game === root) assertForkRevision(root, sha, false, ctx.env);
    const missingAssets = unlisted(
      (await readLock(game))?.assets.map((entry) => entry.id) ?? [],
      await scanReferences(game),
    );
    if (missingAssets.length)
      throw new CommandError(
        `assets.lock.json does not list assets the code uses:\n${missingAssets.map(({ id, file }) => `${id} (${file})`).join('\n')}\nTry: gm assets use <id>`,
      );
    const scratchRoot = join(root, '.gm', 'tmp');
    const recipe = game === root ? rootRecipe : null;
    if (game === root) ensureForkDirectory(game, scratchRoot);
    else mkdirSync(scratchRoot, { recursive: true });
    const scratch = mkdtempSync(join(scratchRoot, 'preview-'));
    try {
      const pkg = readGamePackage(game, game === root);
      const script = pkg.scripts?.build ?? '';
      if (!script) throw new CommandError('the game has no build script');
      const dist = game === root ? join(scratch, 'dist') : join(game, 'dist');
      const childEnv: NodeJS.ProcessEnv = { ...ctx.env, NODE_ENV: 'production', OGM_AGENT_TOKEN: undefined };
      if (game === root) {
        childEnv.OGM_ASSETS_ROOT = ctx.assetsRoot ?? undefined;
        childEnv.OGM_BLOB_ROOT = ctx.blobRoot ?? undefined;
      }
      delete childEnv.OGM_INTERNAL_TOKEN;
      delete childEnv.OGM_HOOK_SECRET_FILE;
      if (game === root) {
        const history = await buildForkSnapshot(game, childEnv, dist, undefined, recipe?.packageManager ?? 'pnpm');
        if (history) ctx.err(`previous generated assets kept at ${history}`);
      } else {
        const build = spawnSync('pnpm', publishBuildArgs(script), {
          cwd: game,
          env: childEnv,
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024,
        });
        if (build.status !== 0)
          throw new CommandError(
            `the game's build failed:\n${(build.stderr || build.stdout || build.error?.message || '').split('\n').slice(-20).join('\n')}`,
          );
      }
      if (game === root) assertForkBuildOutput(game, dist);
      if (game === root) assertForkRevision(root, sha, true, ctx.env);
      if (existsSync(dist)) assertRegularBuildFiles(dist, 'preview builds');
      const required = ['index.html', 'manifest.json', 'design/design.json', 'credits.json'];
      const missing = required.filter((file) => !existsSync(join(dist, file)));
      if (missing.length)
        throw new CommandError(`the build wrote no ${missing.map((file) => `dist/${file}`).join(', ')}`);
      if (readFileSync(join(dist, 'index.html'), 'utf8').includes('="/assets/'))
        throw new CommandError('dist/index.html loads assets from the origin root; set a relative base');
      const stage = join(scratch, 'stage');
      cpSync(dist, stage, { recursive: true, verbatimSymlinks: true });
      for (const file of recipe ? [] : ['manifest.json', 'achievements.json']) {
        if (game === root ? !hasForkMetadataFile(game, file, 'preview') : !existsSync(join(game, file))) continue;
        mkdirSync(dirname(join(stage, file)), { recursive: true });
        if (file === 'manifest.json') stageGameManifest(join(game, file), join(stage, file));
        else cpSync(join(game, file), join(stage, file));
      }
      await tellUndeclaredPlay(join(stage, 'manifest.json'), ctx.err);
      const assetLock = join(game, 'assets.lock.json');
      if (existsSync(join(stage, UI_LIBRARY_LOCK_FILE))) {
        const manifest = JSON.parse(readFileSync(join(stage, 'manifest.json'), 'utf8')) as {
          uiLibrary?: unknown;
        } | null;
        if (
          uiLibraryPathSchema.safeParse(manifest?.uiLibrary).success &&
          (game === root ? hasForkMetadataFile(game, 'assets.lock.json', 'preview') : existsSync(assetLock))
        ) {
          cpSync(assetLock, join(stage, UI_LIBRARY_PREVIEW_LOCK_FILE), { force: false, errorOnExist: true });
        }
      }
      const archive = join(scratch, 'build.tgz');
      const tar = spawnSync(hostTar, ['--format=ustar', '-czf', archive, '-C', stage, '.'], {
        encoding: 'utf8',
        env: { PATH: path },
      });
      if (tar.status !== 0)
        throw new CommandError(`cannot archive the build: ${tar.stderr || tar.error?.message || ''}`);
      let preview: { buildId: string; gameId: string };
      if (workerUpload) {
        const directory = join(root, '.gm', 'preview');
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        const id = randomUUID();
        const requestFile = join(directory, `${id}.json`);
        const archiveFile = join(directory, `${id}.tgz`);
        const responseFile = join(directory, `${id}.response`);
        try {
          writeFileSync(archiveFile, readFileSync(archive), { mode: 0o600, flag: 'wx' });
          writeFileSync(
            `${requestFile}.tmp`,
            JSON.stringify({ state: 'pending', token: workerUpload.token, ticket, slug, sha, branch: branchId }),
            { mode: 0o600, flag: 'wx' },
          );
          renameSync(`${requestFile}.tmp`, requestFile);
          const deadline = Date.now() + 300_000;
          let result: { state: string; gameId?: string; buildId?: string; error?: string } | undefined;
          while (Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 250));
            try {
              result = JSON.parse(readFileSync(responseFile, 'utf8')) as typeof result;
            } catch {
              continue;
            }
            if (result?.state === 'failed') throw new CommandError(result.error || 'preview upload failed');
            if (result?.state === 'done' && result.gameId && result.buildId) break;
          }
          if (result?.state !== 'done' || !result.gameId || !result.buildId)
            throw new CommandError('preview upload timed out waiting for the host relay');
          preview = { gameId: result.gameId, buildId: result.buildId };
        } finally {
          rmSync(`${requestFile}.tmp`, { force: true });
          rmSync(requestFile, { force: true });
          rmSync(responseFile, { force: true });
          rmSync(archiveFile, { force: true });
        }
      } else {
        const secret = readFileSync(ctx.blobApi!.secretFile, 'utf8').trim();
        if (!secret) throw new CommandError('daemon hook secret is empty');
        const url = `${ctx.blobApi!.url.replace(/\/+$/, '')}/internal/games/${encodeURIComponent(slug)}/previews/${ticket}`;
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${secret}`,
            'x-gm-sha': sha,
            'x-gm-branch': branchId,
            'content-type': 'application/gzip',
          },
          body: readFileSync(archive),
          signal: AbortSignal.timeout(300_000),
        });
        const body = await response.text();
        if (response.status !== 201) throw new CommandError(`preview upload failed (HTTP ${response.status}): ${body}`);
        preview = JSON.parse(body) as { buildId: string; gameId: string };
      }
      if (ctx.json) printJson(ctx, { state: 'done', ticket, sha, gameId: preview.gameId, buildId: preview.buildId });
      else ctx.out(`preview ready for ticket ${ticket}: ${preview.buildId}`);
      return EXIT.ok;
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  },
};
