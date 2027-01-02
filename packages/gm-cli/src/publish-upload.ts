import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

import {
  BuildUploadSchema,
  gameUploadsPath,
  UI_LIBRARY_LOCK_FILE,
  UPLOAD_COMMIT_HEADER,
  UPLOAD_DAYS,
  UPLOAD_TIME_MS,
  uploadPicturePath,
  type BuildUpload,
} from '@ogm/contracts';

import { errorOf, requireCredential, userRequest, type Answer } from './account/client.js';
import { readCredential } from './account/store.js';
import { plain } from './account/sign-in.js';
import { CommandError, EXIT, UsageError, type GmContext } from './command.js';
import { checkPublishDist } from './dist-validation.js';
import { copyAt, differences } from './game-source/copy.js';
import { publishBuildArgs } from './publish-build-args.js';
import { publishAssetManifests, publishRepoFiles } from './publish-inventory.js';
import { publishChildEnv } from './publish-sandbox.js';
import { assertPublishCheckout } from './publish-worktree.js';
import { stagePublishMetadata } from './stage-game-manifest.js';

/** The id of a game that the signed-in user may open, by its slug. */
export async function gameId(ctx: GmContext, slug: string): Promise<string> {
  const answer = await userRequest(ctx, `/games/resolve/${encodeURIComponent(slug)}`);
  const id = (answer.body as { game?: { id?: unknown } } | undefined)?.game?.id;
  if (answer.status !== 200 || typeof id !== 'string') throw new UsageError(`no game "${slug}" for you`, 'gm whoami');
  return id;
}

/** What the app says against a request, in its own words where it has any. */
export function refusedBy(answer: Answer): CommandError {
  const { message, details } = (answer.body ?? {}) as { message?: unknown; details?: { reasons?: unknown } };
  const reasons = Array.isArray(details?.reasons) ? (details.reasons as { detail?: unknown }[]) : [];
  const why = [errorOf(answer) ?? `HTTP ${answer.status}`, message, ...reasons.map(({ detail }) => detail)].filter(
    (one) => typeof one === 'string',
  );
  return new CommandError(plain(`the app refused: ${why.join(': ')}`));
}

/**
 * Publishes through the app for whoever is signed in, and answers the exit code. On the host of a studio, which has its
 * internal token, it answers that token instead, unless an upload is named.
 */
export async function publishFromOutside(
  ctx: GmContext,
  slug: string,
  flags: Record<string, unknown>,
  token: string | undefined,
): Promise<number | string> {
  const { build, checkout } = flags as { build?: string; checkout?: string };
  if (build === undefined && token) return token;
  if (build === undefined && !readCredential(ctx))
    throw new UsageError(
      'not signed in, and no internal token of a studio',
      'gm login; on the host of a studio set OGM_INTERNAL_TOKEN in ~/.config/ogm/env/api.env',
    );
  if (flags.sha || flags.api || flags.keep || flags['expected-binding'])
    throw new UsageError('--sha, --api, --keep and --expected-binding are for the host of a studio', 'gm help publish');
  if (flags.hold)
    throw new UsageError('an upload with your sign-in is never released by itself', 'gm publish <slug> --build <id>');
  return publishUpload(ctx, slug, { build, checkout, look: flags['dry-run'] === true });
}

function uploadOf(answer: Answer): BuildUpload {
  if (answer.status === 413) throw new CommandError('this build is larger than the address of the app takes');
  if (answer.status >= 400) throw refusedBy(answer);
  const parsed = BuildUploadSchema.safeParse(answer.body);
  if (!parsed.success) throw new CommandError('the app answered something this gm does not know; update gm');
  return parsed.data;
}

/** Shows which check refused the build and keeps its pictures beside the game. */
async function showRefusal(ctx: GmContext, id: string, { buildId, refusal }: BuildUpload): Promise<void> {
  ctx.err(`refused by the check "${plain(refusal?.check ?? 'unknown')}"`);
  for (const line of refusal?.detail?.split('\n') ?? []) ctx.err(`  ${plain(line)}`);
  const { app, token } = requireCredential(ctx);
  const folder = join('.gm', `upload-${buildId}`);
  for (const name of refusal?.pictures ?? []) {
    if (!/^[A-Za-z0-9][\w-]*\.png$/u.test(name)) continue;
    const picture = await fetch(`${app}/api/v1${uploadPicturePath(id, buildId, name)}`, {
      ...{ headers: { authorization: `Bearer ${token}` }, redirect: 'error' },
      signal: AbortSignal.timeout(30_000),
    }).catch(() => undefined);
    if (!picture?.ok) continue;
    await mkdir(join(ctx.cwd, folder), { recursive: true });
    await writeFile(join(ctx.cwd, folder, name), new Uint8Array(await picture.arrayBuffer()));
    ctx.err(`  picture: ${join(folder, name)}`);
  }
}

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, input?: string): Buffer {
  const result = spawnSync(command, args, { cwd, env, input, maxBuffer: 2 ** 30 });
  if (!result.error && result.status === 0) return result.stdout;
  const said = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim().split('\n').slice(-20).join('\n');
  throw new CommandError(`${command} ${args[0]} failed: ${result.error?.message ?? said}`);
}

/** The commit of the game's folder, which has to hold every file as it is there now. */
function commitOf(ctx: GmContext, game: string, env: NodeJS.ProcessEnv): string {
  /* What `gm game open` got has local commits only; the app knows the one on main that it came from. */
  const opened = copyAt(ctx, game);
  if (opened) {
    if (differences(ctx, opened).length === 0) return opened.commit;
    throw new UsageError(
      'your work here is not on main, so it cannot be released',
      'gm change submit, and once the change is merged gm game open',
    );
  }
  const changed = run('git', ['status', '--porcelain', '--', '.', ':(exclude).gm'], game, env).toString().trim();
  if (changed)
    throw new CommandError(`these files are in no commit, so nobody could find the source of this build:\n${changed}`);
  return run('git', ['rev-parse', 'HEAD'], game, env).toString().trim();
}

/** Files of a build in one fixed order and with one fixed time, so that the same build is the same archive. */
function pack(folder: string, env: NodeJS.ProcessEnv): Buffer {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(folder.length + 1)
        .replaceAll('\\', '/'),
    )
    /* The app takes no hidden file but this one. */
    .filter((path) => path === UI_LIBRARY_LOCK_FILE || !path.split('/').some((part) => part.startsWith('.')))
    .sort();
  for (const path of files) utimesSync(join(folder, path), 0, 0);
  const args = ['--format=ustar', '-cf', '-', '-C', folder, '-T', '-'];
  /* macOS adds hidden files of its own without this. */
  const list = files.map((path) => `./${path}\n`).join('');
  return gzipSync(run('tar', args, folder, { ...env, COPYFILE_DISABLE: '1' }, list));
}

/** Builds the game in this folder as the players would get it, and packs it. */
function buildHere(ctx: GmContext, game: string): { commit: string; archive: Buffer } {
  assertPublishCheckout(game);
  if (!existsSync(join(game, 'package.json')) || !existsSync(join(game, 'manifest.json')))
    throw new UsageError(`no game in ${game}`, "run it in the game's folder or pass --checkout <folder>");
  const env = publishChildEnv(ctx.env) as NodeJS.ProcessEnv;
  const commit = commitOf(ctx, game, env);
  const { scripts } = JSON.parse(readFileSync(join(game, 'package.json'), 'utf8')) as {
    scripts?: Record<string, string>;
  };
  rmSync(join(game, 'dist'), { recursive: true, force: true });
  /* A game in a repository of its own has its lockfile beside it. */
  const standalone = existsSync(join(game, 'pnpm-lock.yaml'));
  run('pnpm', publishBuildArgs(scripts?.build ?? '', standalone, false), game, env);
  if (commitOf(ctx, game, env) !== commit) throw new CommandError('the commit changed while the game was built');
  const files = mkdtempSync(join(tmpdir(), 'gm-upload-'));
  try {
    cpSync(join(game, 'dist'), files, { recursive: true });
    stagePublishMetadata(game, files, [...publishRepoFiles, ...publishAssetManifests], true);
    const wrong = checkPublishDist(files);
    if (wrong.length) throw new CommandError(wrong.join('\n'));
    return { commit, archive: pack(files, env) };
  } finally {
    rmSync(files, { recursive: true, force: true });
  }
}

/**
 * `gm publish <slug>` for whoever is signed in and not on the studio's host (#4698): builds here and uploads the
 * finished files. With `--build <id>` it goes on with such an upload: says where it is, and releases it once it has
 * passed. 75 means that the app is at work, and that the same command goes on later.
 */
async function publishUpload(
  ctx: GmContext,
  slug: string,
  flags: { build?: string; checkout?: string; look: boolean },
): Promise<number> {
  const id = await gameId(ctx, slug);
  const say = (line: string) => (ctx.json ? undefined : ctx.out(line));
  let upload: BuildUpload;
  const done = (code: number) => {
    if (ctx.json) ctx.out(JSON.stringify(upload));
    return code;
  };
  const preview = () =>
    upload.preview && say(`preview, for the game's editors only: ${requireCredential(ctx).app}${upload.preview}`);
  if (flags.build === undefined) {
    const { commit, archive } = buildHere(ctx, resolve(ctx.cwd, flags.checkout ?? '.'));
    const size = `${(archive.length / 2 ** 20).toFixed(1)} MB`;
    if (flags.look) {
      ctx.out(ctx.json ? JSON.stringify({ commit, bytes: archive.length }) : `built ${commit}, ${size}; not uploaded`);
      return EXIT.ok;
    }
    say(`uploading the build of ${commit}, ${size}`);
    const file = { bytes: archive, type: 'application/gzip', name: 'build.tgz' };
    const headers = { [UPLOAD_COMMIT_HEADER]: commit };
    upload = uploadOf(await userRequest(ctx, gameUploadsPath(id), { file, headers, timeoutMs: UPLOAD_TIME_MS }));
    preview();
    if (upload.state === 'checking') say('the app checks it now; nobody else gets it before you release it:');
    say(`gm publish ${slug} --build ${upload.buildId}`);
    return done(upload.state === 'checking' ? EXIT.host : EXIT.ok);
  }
  const path = gameUploadsPath(id, flags.build);
  upload = uploadOf(await userRequest(ctx, path));
  if (upload.state === 'refused') {
    await showRefusal(ctx, id, upload);
    return done(EXIT.failed);
  }
  if (upload.state === 'released') {
    say(`published as ${plain(upload.version ?? '')}`);
    return done(EXIT.ok);
  }
  preview();
  if (upload.state === 'checking') {
    say('the app is still checking it');
    return done(EXIT.host);
  }
  if (flags.look) {
    say(`it passed; without --dry-run this releases it (it is deleted ${UPLOAD_DAYS} days after the upload)`);
    return done(EXIT.ok);
  }
  const answer = await userRequest(ctx, `/games/${encodeURIComponent(id)}/publish`, {
    ...{ body: { buildId: upload.buildId }, timeoutMs: 5 * 60_000 },
  });
  /* A game that never had a version has to be released again after that check; a later one goes out by itself. */
  const waits = errorOf(answer) === 'release_check_required';
  if (answer.status >= 400 && !waits) throw refusedBy(answer);
  upload = uploadOf(await userRequest(ctx, path));
  const live = upload.state === 'released';
  say(
    live
      ? `published as ${plain(upload.version ?? '')}`
      : 'the app does the last check of the release; run this again later',
  );
  return done(live ? EXIT.ok : EXIT.host);
}
