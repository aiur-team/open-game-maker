import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  cpSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { availableParallelism, homedir, loadavg } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ConfigError, loadEnv } from '@ogm/config';
import { ROOT_GAME_PATH } from '@ogm/contracts';

import { checkPublishDist } from '../../dist-validation.js';
import { CommandError, EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { printJson } from '../../context.js';
import { gameDir, workspaceRoot } from '../../outbox.js';
import { inventoryCandidates, mergeInventory } from '../../decision-inventory.js';
import { scanReferences, unlisted } from '../../references.js';
import { saveMain, scanMain } from '../../used-in.js';
import { mergePrototypeReviews, parsePrototypeReview } from '../../prototype-review.js';
import { isTestPath } from '../../pr-review-check.js';
import {
  publishSandboxEnv,
  sandboxExecutable,
  sandboxPath,
  trustedExecutable,
  writePublishSandbox,
} from '../../publish-sandbox.js';
import { publishBuildHash } from '../../publish-build-hash.js';
import {
  legacyBlobGrants,
  readPublishInventory,
  readPublishLock,
  stagePublishAssets,
  stagingError,
} from '../../publish-assets.js';
import { safePublishTestScript } from '../../publish-test-script.js';
import { publishSparsePaths } from '../../publish-worktree.js';
import { coreOf } from '../../publish-core.js';
import { stageGameManifest } from '../../stage-game-manifest.js';
import { stageMiniForPublish } from '../../handheld/publish-step.js';
import {
  assertForkBuildOutput,
  assertRegularBuildFiles,
  forkBuildRecipe,
  hasForkMetadataFile,
  readGamePackage,
} from '../../fork-build.js';
import {
  failedTestFiles,
  hostSaturated,
  namesTestFiles,
  onlyTimeouts,
  retryTestArgs,
} from '../../publish-test-retry.js';

/*
 * The operator's publish for a game registered against a repository whose own tickets are not Game Maker jobs: no
 * daemon `before_remove` hook ever stages a build for it, so this builds the game at a commit and uploads the same
 * archive the hook would, through the API's operator routes (#581).
 */

// Read from the environment first, then from the host's api.env; a bad value refuses this command only.
const ENV = {
  OGM_INTERNAL_TOKEN: { kind: 'secret', required: false },
  OGM_API_PORT: { kind: 'port', required: false },
  OGM_APP_ORIGIN: { kind: 'url', required: false },
  OGM_GAMES_ORIGIN: { kind: 'url', required: false },
  OGM_ASSETS_ROOT: { kind: 'path', required: false },
  OGM_BLOB_ROOT: { kind: 'path', required: false },
  OGM_PUBLISH_BUILD_TIMEOUT_MS: { kind: 'int', default: '1800000' },
  // 1-minute load, as % of the cores, at which a test timeout counts as the host's, not the game's (og#1641).
  OGM_PUBLISH_SATURATED_LOAD_PCT: { kind: 'int', default: '200' },
  // Test and hook timeout of that one rerun (core #2276).
  OGM_PUBLISH_RETRY_TEST_TIMEOUT_MS: { kind: 'int', default: '300000' },
} as const;

const OUTPUT_BYTES = 64 * 1024 * 1024;
// The archive the daemon's hook uploads: dist/ plus the repository's own manifest, base design, achievements and
// asset lock (the API's release rights check judges the build's a/ files against it).
const FROM_REPO = ['manifest.json', 'design/design.json', 'achievements.json', 'assets.lock.json'];

type Facts = {
  gameId: string;
  slug: string;
  repoPath: string;
  repoVisibility: 'public' | 'private';
  /** Listed in the public catalogue; a private game is not. */
  listed: boolean;
  checkout: string;
  repo: { owner: string; name: string };
  lastReviewedSha: string | null;
  previousBuildSha: string | null;
};

class RequestUncertain extends CommandError {}
class RequestTimeout extends RequestUncertain {}

/** `NAME=value` lines of one env file, read without sourcing it (the files also hold secrets). */
export function readEnvFile(file: string): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (match) values[match[1]!] = match[2]!.replace(/^"(.*)"$/, '$1');
  }
  return values;
}

export function hostEnv(ctx: GmContext, home: string) {
  // OGM_ENV_DIR names the host's env directory, as for the other host tools.
  const file = readEnvFile(join(ctx.env?.OGM_ENV_DIR || join(home, '.config', 'ogm', 'env'), 'api.env'));
  const source: Record<string, string> = {};
  for (const name of Object.keys(ENV)) {
    const value = ctx.env?.[name] || file[name];
    if (value) source[name] = value;
  }
  try {
    return loadEnv('gm publish', ENV, source);
  } catch (error) {
    if (error instanceof ConfigError) throw new UsageError(error.message, 'fix the value in ~/.config/ogm/env/api.env');
    throw error;
  }
}

/** The game whose folder holds the nearest gm.manifest.json above cwd; its folder is `games/<slug>`. */
function slugFromCwd(cwd: string): string {
  const refusal = new UsageError('gm publish needs a game slug outside a game folder', 'gm publish <slug>');
  let root: string;
  try {
    root = workspaceRoot(cwd);
  } catch {
    throw refusal;
  }
  const dir = gameDir(cwd, root);
  // A standalone game's manifest sits at the repository root, whose directory name is not its slug.
  if (resolve(dir) === resolve(root) || !existsSync(join(dir, 'gm.manifest.json'))) throw refusal;
  return basename(dir);
}

function tail(text: string, lines = 20): string {
  return text.trimEnd().split('\n').slice(-lines).join('\n');
}

/** Copy directories and regular files only: symlinks, FIFOs and devices a build left behind are skipped. */
function copyRegularTree(from: string, to: string): void {
  let info;
  try {
    info = lstatSync(from);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  if (info.isSymbolicLink()) return;
  if (info.isDirectory()) {
    mkdirSync(to, { recursive: true });
    for (const name of readdirSync(from)) copyRegularTree(join(from, name), join(to, name));
  } else if (info.isFile()) {
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to);
  }
}

/** Reuse generated asset work from the registered checkout; cache entries remain content-addressed and validated. */
export function seedAssetCache(sourceGame: string, targetGame: string): void {
  const source = join(sourceGame, '.gm', 'cache', 'assets');
  if (!existsSync(source)) return;
  copyRegularTree(source, join(targetGame, '.gm', 'cache', 'assets'));
}

/** fetch's own message is a bare "fetch failed"; the socket's reason sits on its cause. */
function reason(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause instanceof Error ? error.cause : null;
  if (!cause) return error.message;
  const code = (cause as { code?: unknown }).code;
  return `${error.message} (${typeof code === 'string' ? `${code}: ` : ''}${cause.message})`;
}

/*
 * A connection that drops before an answer (#646: the first upload after a long build failed with "fetch failed" and
 * an immediate rerun published) is tried once more. A timeout is not, as the API may still be working on the request,
 * and nor is an answer that breaks off: the API has acted by then, and a second upload would publish a second build.
 */
export async function request(url: string, init: RequestInit): Promise<{ status: number; body: string }> {
  for (let attempt = 1; ; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      if (attempt === 1 && !timedOut) continue;
      if (timedOut) throw new RequestTimeout(`no answer from ${url}: ${reason(error)}`);
      throw new RequestUncertain(`no answer from ${url}: ${reason(error)}`);
    }
    try {
      return { status: response.status, body: await response.text() };
    } catch (error) {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
        throw new RequestTimeout(`the answer from ${url} timed out (HTTP ${response.status}): ${reason(error)}`);
      throw new RequestUncertain(`the answer from ${url} broke off (HTTP ${response.status}): ${reason(error)}`);
    }
  }
}

async function readFacts(api: string, token: string, slug: string): Promise<Facts> {
  const url = `${api}/internal/operator/games/${encodeURIComponent(slug)}`;
  const { status, body } = await request(url, {
    headers: { 'x-ogm-internal': token },
    signal: AbortSignal.timeout(20_000),
  });
  if (status === 404) throw new UsageError(`game "${slug}" is not registered at ${api}`, 'register the game first');
  if (status === 401) throw new UsageError(`the API at ${api} refused the internal token`, 'check api.env');
  if (status !== 200) throw new CommandError(`the API answered HTTP ${status} for game "${slug}": ${body}`);
  let answer: {
    game?: {
      id?: string;
      slug?: string | null;
      repoVisibility?: 'public' | 'private' | null;
      repo?: { path?: string | null; owner?: string | null; name?: string | null };
    };
    visibility?: 'listed' | 'private';
    daemon?: { checkoutPath?: string | null } | null;
    latestPrototypeReview?: { sha?: string } | null;
    build?: { gitSha?: string } | null;
  };
  try {
    answer = JSON.parse(body) as typeof answer;
  } catch {
    throw new CommandError(`the API's answer for game "${slug}" is not JSON: ${body.slice(0, 200)}`);
  }
  const gameId = answer.game?.id ?? '';
  // `''` is a standalone game at the repository root; only a missing path means no source is registered.
  const repoPath = answer.game?.repo?.path;
  if (!gameId) throw new CommandError(`the API's answer for "${slug}" carried no game id`);
  if (repoPath == null)
    throw new UsageError(`game "${slug}" has no repository folder registered`, 'register the game first');
  return {
    gameId,
    slug: answer.game?.slug || slug,
    repoPath,
    repoVisibility: answer.game?.repoVisibility === 'private' ? 'private' : 'public',
    listed: answer.visibility === 'listed',
    checkout: answer.daemon?.checkoutPath ?? '',
    repo: { owner: answer.game?.repo?.owner ?? '', name: answer.game?.repo?.name ?? '' },
    lastReviewedSha: answer.latestPrototypeReview?.sha ?? null,
    previousBuildSha: answer.build?.gitSha ?? null,
  };
}

export const command: GmCommand = {
  name: 'publish',
  summary: "build a registered game at its repository's main (or a commit) and publish it",
  usage: '[<slug>] [--sha <ref>] [--checkout <path>] [--api <url>] [--keep] [--dry-run]',
  example: 'publish blobs --sha 4a3e51ee',
  flags: {
    sha: { type: 'string', help: "commit or ref to build (default the game repository's remote main)" },
    checkout: { type: 'string', help: "repository checkout to build from (default the game daemon's checkout)" },
    api: { type: 'string', help: 'API base URL (default http://127.0.0.1:$OGM_API_PORT from api.env)' },
    keep: { type: 'boolean', default: false, help: 'keep the scratch worktree and the archive' },
    'dry-run': { type: 'boolean', default: false, help: 'show registered game facts without building or publishing' },
  },
  async run(ctx, args, flags) {
    if (args.length > 1) throw new UsageError('gm publish takes at most one game slug', 'gm help publish');
    const slug = args[0] ?? slugFromCwd(ctx.cwd);
    const home = ctx.home ?? homedir();
    const env = hostEnv(ctx, home);
    for (const name of ['OGM_PUBLISH_BUILD_TIMEOUT_MS', 'OGM_PUBLISH_RETRY_TEST_TIMEOUT_MS'] as const)
      if (env[name] < 1)
        throw new UsageError(`${name} must be positive`, 'set a positive millisecond value in api.env');
    if (!env.OGM_INTERNAL_TOKEN) {
      throw new UsageError('no internal token', 'set OGM_INTERNAL_TOKEN in ~/.config/ogm/env/api.env');
    }
    const token = env.OGM_INTERNAL_TOKEN;
    let api = typeof flags.api === 'string' ? flags.api : '';
    if (!api) {
      if (!env.OGM_API_PORT) throw new UsageError('no API port', 'set OGM_API_PORT in api.env or pass --api <url>');
      api = `http://127.0.0.1:${env.OGM_API_PORT}`;
    }
    api = api.replace(/\/+$/, '');
    const say = (line: string) => {
      if (!ctx.json) ctx.out(line);
    };

    const facts = await readFacts(api, token, slug);
    const standalone = facts.repoPath === ROOT_GAME_PATH;
    if (flags['dry-run'] === true) {
      if (ctx.json) printJson(ctx, facts);
      else ctx.out(`registered ${facts.slug}: ${facts.repoPath || '.'} (${facts.gameId})`);
      return EXIT.ok;
    }
    const checkout = typeof flags.checkout === 'string' ? flags.checkout : facts.checkout;
    if (!checkout) throw new UsageError('no checkout', 'pass --checkout <path> or register the game with a daemon');
    if (!existsSync(checkout)) throw new UsageError(`checkout not found: ${checkout}`, 'pass --checkout <path>');

    // The build never sees the token; a fetch that wants credentials fails instead of prompting.
    const childEnv: Record<string, string | undefined> = { ...ctx.env, GIT_TERMINAL_PROMPT: '0' };
    delete childEnv.OGM_INTERNAL_TOKEN;
    const sandbox = { profile: '', workspace: '', launcher: '', path: '' };
    const hostCommand = (cmd: string, extraEnv: Record<string, string>) => {
      const env = { ...childEnv, ...extraEnv };
      if (!standalone) return { executable: cmd, env };
      const workspaces = sandbox.workspace ? [checkout, sandbox.workspace] : [checkout];
      const path = sandboxPath(workspaces, env.PATH ?? '/usr/bin:/bin');
      return {
        executable: isAbsolute(cmd) ? cmd : trustedExecutable(cmd, workspaces, path),
        env: { ...env, PATH: path },
      };
    };
    const exec = (
      cmd: string,
      cmdArgs: string[],
      cwd: string,
      extraEnv: Record<string, string> = {},
      timeout = 300_000,
      profile = 'gamebuilder',
    ) => {
      const sandboxed = cmd === 'pnpm' || cmd === 'npm';
      if (sandboxed && !sandbox.profile) throw new CommandError('game check sandbox is not configured');
      if (sandboxed && !sandbox.launcher) {
        sandbox.path = sandboxPath([checkout, sandbox.workspace], childEnv.PATH ?? '/usr/bin:/bin');
        sandbox.launcher = sandboxExecutable([checkout, sandbox.workspace], sandbox.path);
      }
      const sandboxTmp = sandboxed ? mkdtempSync(join(cwd, '.gm-publish-tmp-')) : '';
      // Node's output to a pipe arrives empty inside the sandbox, so the command writes it to files in its work dir.
      const outFile = join(sandboxTmp, 'stdout');
      const errFile = join(sandboxTmp, 'stderr');
      /* gametest lifts the sandbox's socket filter; the loopback-only network namespace is what keeps it offline. */
      const loopbackOnly = profile === 'gametest';
      const launch = sandboxed
        ? {
            executable: sandbox.launcher,
            env: publishSandboxEnv(
              {
                ...childEnv,
                HOME: home,
                TMPDIR: sandboxTmp,
                XDG_RUNTIME_DIR: sandboxTmp,
                ...extraEnv,
                PATH: sandbox.path,
              },
              sandbox.profile,
            ),
          }
        : hostCommand(cmd, extraEnv);
      const result = spawnSync(
        launch.executable,
        sandboxed
          ? [
              'sandbox',
              '-P',
              profile,
              ...(loopbackOnly ? [] : ['--sandbox-state-disable-network']),
              '-C',
              cwd,
              '--',
              ...(loopbackOnly ? ['unshare', '-rn'] : []),
              'sh',
              '-c',
              `${loopbackOnly ? 'ip link set lo up || echo "gm publish: no loopback for the game tests" >&2; ' : ''}out=$1 err=$2; shift 2; exec "$@" >"$out" 2>"$err"`,
              'sh',
              outFile,
              errFile,
              cmd,
              ...cmdArgs,
            ]
          : cmdArgs,
        {
          cwd,
          env: launch.env,
          encoding: 'utf8',
          maxBuffer: OUTPUT_BYTES,
          timeout,
        },
      );
      const captured = (file: string) => {
        if (!sandboxed) return '';
        let fd: number | undefined;
        try {
          // The checkout is untrusted: never follow a replaced capture file into the host's filesystem.
          fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
          return fstatSync(fd).isFile() ? readFileSync(fd, 'utf8') : '';
        } catch {
          return '';
        } finally {
          if (fd !== undefined) closeSync(fd);
        }
      };
      const out = `${result.stdout ?? ''}${captured(outFile)}`;
      const err = `${result.stderr ?? ''}${captured(errFile)}${result.error?.message ?? ''}`;
      if (sandboxTmp) rmSync(sandboxTmp, { recursive: true, force: true });
      const output = tail(`${out}\n${err}`);
      return {
        ok: result.status === 0,
        timedOut: (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT',
        out,
        err,
        failure: `${output || '(no output)'}\nexit status ${result.status ?? 'none'}, signal ${result.signal ?? 'none'}`,
      };
    };
    const git = (gitArgs: string[]) => exec('git', ['-C', checkout, ...gitArgs], checkout);
    if (!git(['rev-parse', '--git-dir']).ok) throw new UsageError(`not a git checkout: ${checkout}`, 'pass --checkout');
    const revParse = (ref: string) => {
      const result = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
      const commit = result.out.trim();
      return result.ok && /^[0-9a-f]{40}$/.test(commit) ? commit : null;
    };

    // The default is the remote's main as it is now: a stale instance checkout once built a broken old commit.
    const previousOriginMainSha = revParse('refs/remotes/origin/main');
    let commit: string | null;
    if (typeof flags.sha === 'string') {
      commit = revParse(flags.sha);
      if (!commit) {
        git(['fetch', '--quiet', 'origin']);
        commit = revParse(flags.sha);
      }
      if (!commit) throw new UsageError(`cannot resolve "${flags.sha}" to a commit in ${checkout}`, 'pass a SHA');
    } else {
      const fetched = git(['fetch', '--quiet', 'origin', '+refs/heads/main:refs/remotes/origin/main']);
      if (!fetched.ok) throw new CommandError(`cannot fetch main from ${checkout}'s origin: ${tail(fetched.err, 3)}`);
      commit = revParse('refs/remotes/origin/main');
      if (!commit) throw new CommandError(`origin/main does not name a commit in ${checkout}`);
    }
    say(`building ${facts.repoPath || '.'} at ${commit}`);

    const workRoot = join(home, '.local', 'state', 'ogm', 'publish');
    mkdirSync(workRoot, { recursive: true });
    // git refuses a worktree path that already exists, so the scratch directory names a child git creates.
    const scratch = mkdtempSync(join(workRoot, `${facts.slug}.`));
    const work = join(scratch, facts.slug);
    sandbox.profile = join(scratch, 'sandbox-profile');
    mkdirSync(sandbox.profile, { mode: 0o700 });
    const assetsRoot = ctx.env?.OGM_ASSETS_ROOT ? ctx.assetsRoot : (env.OGM_ASSETS_ROOT ?? ctx.assetsRoot);
    const blobRoot = ctx.env?.OGM_BLOB_ROOT ? ctx.blobRoot : (env.OGM_BLOB_ROOT ?? ctx.blobRoot);
    const protectedRoots = [assetsRoot, blobRoot]
      .filter((root): root is string => !!root)
      .flatMap((root) => (existsSync(root) ? [root, realpathSync(root)] : [root]));
    const stagedAssets = join(scratch, 'assets');
    const npmCache = join(scratch, 'npm-cache');
    mkdirSync(npmCache, { recursive: true });
    let publishIndexCache: string | null = join(home, '.cache', 'ogm', 'assets', 'publish-index');
    try {
      // The sandbox must be able to deny this trusted cache before game code runs.
      mkdirSync(publishIndexCache, { recursive: true, mode: 0o700 });
    } catch {
      publishIndexCache = null;
    }
    const archive = join(workRoot, `${facts.slug}-${commit}.tgz`);
    let stage: string | null = null;
    let testArtifactSha256: string | undefined;
    let checkedSizes: string[] = [];
    try {
      const rootPackage = git(['show', `${commit}:package.json`]);
      const games = git(['ls-tree', '-d', '-z', '--name-only', `${commit}:games`]);
      const sparse =
        rootPackage.ok && games.ok
          ? publishSparsePaths(facts.repoPath, facts.slug, rootPackage.out, games.out.split('\0').filter(Boolean))
          : null;
      const added = git(['worktree', 'add', '--quiet', '--detach', ...(sparse ? ['--no-checkout'] : []), work, commit]);
      if (!added.ok) throw new CommandError(`cannot check ${commit} out of ${checkout}: ${tail(added.err, 3)}`);
      sandbox.workspace = work;
      if (sparse) {
        const configured = exec('git', ['-C', work, 'sparse-checkout', 'set', '--cone', '--', ...sparse], work);
        if (!configured.ok) throw new CommandError(`cannot configure sparse checkout: ${tail(configured.err, 3)}`);
        const populated = exec('git', ['-C', work, 'reset', '--hard', commit], work);
        if (!populated.ok) throw new CommandError(`cannot populate sparse checkout: ${tail(populated.err, 3)}`);
      }
      const game = join(work, facts.repoPath);
      if (!existsSync(join(game, 'package.json'))) {
        throw new CommandError(`${facts.repoPath || '.'} has no package.json in ${checkout} at ${commit}`);
      }
      const recipe = forkBuildRecipe(work, game);
      const manager = recipe?.packageManager ?? 'pnpm';
      let storePath: string | undefined;
      if (manager === 'pnpm') {
        // pnpm installs need its store; builds and tests need only its project registry.
        // Resolve the host store outside the worktree so the game's .npmrc cannot choose a writable path.
        const storeCommand = hostCommand('pnpm', { HOME: home });
        const store = spawnSync(storeCommand.executable, ['store', 'path'], {
          cwd: workRoot,
          env: storeCommand.env,
          encoding: 'utf8',
          timeout: 60_000,
        });
        storePath = store.status === 0 ? store.stdout.trim() : '';
        if (!isAbsolute(storePath)) {
          throw new CommandError(
            `cannot find the pnpm store: ${tail(`${store.stdout ?? ''}\n${store.stderr ?? ''}${store.error?.message ?? ''}`, 3) || '(no output)'}\nexit status ${store.status ?? 'none'}, signal ${store.signal ?? 'none'}`,
          );
        }
        mkdirSync(join(storePath, 'projects'), { recursive: true });
        childEnv.npm_config_store_dir = storePath;
      } else {
        delete childEnv.npm_config_store_dir;
      }
      // The worktree's .git file exists only after checkout; protect it in every sandbox profile.
      writePublishSandbox(
        sandbox.profile,
        home,
        workRoot,
        work,
        protectedRoots,
        [stagedAssets, npmCache],
        storePath,
        npmCache,
      );
      // Main's games, scanned before the build runs their code; saved as the catalogue's used-in index once built.
      // The repository names the games' source in the index; credentials in its URL never do.
      const repoSource =
        git(['remote', 'get-url', 'origin'])
          .out.trim()
          .replace(/\/\/[^/@]*@/, '//') || realpathSync(checkout);
      const usedIn =
        assetsRoot && typeof flags.sha !== 'string' ? await scanMain(work, commit, repoSource, ctx.err) : null;
      const candidates =
        standalone && git(['cat-file', '-e', `${commit}:docs/decisions.json`]).ok
          ? ['docs/decisions.json']
          : inventoryCandidates(facts.slug);
      const inventoryPaths = candidates.filter((path) => git(['cat-file', '-e', `${commit}:${path}`]).ok);
      if (!inventoryPaths.length)
        say(`review gate: no decision inventory for ${facts.slug}; prototype review is not configured`);
      // The game's own build script is its production build; a script that already names a base or a mode keeps it.
      // The base stays relative because the games host serves every build under /g/<gameId>/<buildId>/.
      // The asset list is what ships: refuse before building when the code names an asset the list lacks.
      const record = async (checks: { name: string; result: 'passed' | 'failed' }[], artifactSha256?: string) => {
        const response = await request(
          `${api}/internal/operator/games/${encodeURIComponent(facts.slug)}/publish-checks`,
          {
            method: 'POST',
            headers: { 'x-ogm-internal': token, 'content-type': 'application/json' },
            body: JSON.stringify({
              gitSha: commit,
              surface: 'game',
              sizes: checkedSizes,
              checks,
              ...(artifactSha256 ? { artifactSha256 } : {}),
              ...(testArtifactSha256 ? { testArtifactSha256 } : {}),
            }),
            signal: AbortSignal.timeout(20_000),
          },
        );
        if (response.status !== 201) throw new CommandError(`cannot record game checks (HTTP ${response.status})`);
        const value = JSON.parse(response.body) as { id?: unknown };
        if (typeof value.id !== 'string') throw new CommandError('game check record has no id');
        return value.id;
      };
      const checks: { name: string; result: 'passed' | 'failed' }[] = [];
      const failCheck = async (name: string) => {
        checks.push({ name, result: 'failed' });
        await record(checks);
      };
      let listed: string[];
      let restricted: string[];
      try {
        const lock = await readPublishLock(game);
        listed = lock?.assets.map((entry) => entry.id) ?? [];
        /* Host media and loading art ship too, from their own manifests. */
        restricted = ((await readPublishInventory(game))?.assets ?? [])
          .filter((entry) => entry.rights.redistribution === 'none')
          .map((entry) => entry.id);
      } catch (error) {
        await failCheck('asset lock');
        throw new CommandError(
          `cannot read game asset lock: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (facts.listed && restricted.length > 0) {
        await failCheck('asset lock');
        throw new CommandError(
          `a listed game cannot ship assets whose pack forbids redistribution:\n${restricted.join('\n')}\nTry: make the game private, or replace them`,
        );
      }
      const missingAssets = unlisted(listed, await scanReferences(game));
      if (missingAssets.length > 0) {
        await failCheck('asset references');
        const lines = missingAssets.map(({ id, file }) => `${id} (${file})`).join('\n');
        throw new CommandError(
          `assets.lock.json does not list assets the code uses:\n${lines}\nTry: gm assets use <id>`,
        );
      }
      checks.push({ name: 'asset references', result: 'passed' });

      const pkg = readGamePackage(game, standalone);
      if (recipe) {
        const { owner, name } = facts.repo;
        if (
          typeof owner !== 'string' ||
          !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/u.test(owner) ||
          typeof name !== 'string' ||
          !/^[A-Za-z0-9._-]+$/u.test(name) ||
          name === '.' ||
          name === '..'
        )
          throw new CommandError('npm build recipe needs a registered repository owner and name');
        const repoHash = createHash('sha256').update(`${owner}/${name}`.toLowerCase()).digest('hex');
        const source = join(home, '.config', 'ogm', 'npm-cache', repoHash, facts.slug);
        if (existsSync(source) && (realpathSync(source) !== source || !lstatSync(source).isDirectory()))
          throw new CommandError('unsafe npm cache source');
        copyRegularTree(source, npmCache);
        childEnv.npm_config_cache = npmCache;
        childEnv.npm_config_logs_max = '0';
      }
      const script = pkg.scripts?.build ?? '';
      if (!script) {
        await failCheck('build script present');
        throw new CommandError(`${facts.repoPath || '.'} has no build script`);
      }
      if (!pkg.scripts?.test) {
        await failCheck('test script present');
        throw new CommandError(`${facts.repoPath || '.'} has no game test script`);
      }
      const extra = [
        ...(script.includes('--base') ? [] : ['--base=./']),
        ...(script.includes('--mode') ? [] : ['--mode=published']),
      ];
      const buildEnv: Record<string, string> = { NODE_ENV: 'production' };
      if (recipe) buildEnv.OGM_BUILD_OUTPUT_DIR = join(game, 'dist');
      try {
        await stagePublishAssets(
          game,
          stagedAssets,
          assetsRoot ?? null,
          standalone ? null : (blobRoot ?? null),
          facts.repoVisibility,
          standalone ? undefined : await legacyBlobGrants(game),
          publishIndexCache,
        );
        checks.push({ name: 'asset rights and files', result: 'passed' });
      } catch (error) {
        await failCheck('asset rights and files');
        throw new CommandError(stagingError(error));
      }
      buildEnv.OGM_ASSETS_ROOT = stagedAssets;
      buildEnv.OGM_BLOB_ROOT = join(stagedAssets, 'blob-store');
      buildEnv.GM_ASSET_CACHE_DIR = mkdtempSync(join(work, '.gm-assets-cache-'));
      /*
       * A fresh cache re-encoded every asset on every publish (Blobs ~20 min under load, 2026-12-03). Seed it from this
       * game's own previous publish build only: never from checkouts or the host's shared cache, which unmerged PR
       * builds write. Entries stay content-addressed and checked on read; a failed seed only costs a cold build.
       */
      const keptCache = join(home, '.cache', 'ogm', 'publish-assets', facts.slug);
      try {
        copyRegularTree(keptCache, buildEnv.GM_ASSET_CACHE_DIR);
      } catch (error) {
        ctx.err(`asset cache not reused: ${error instanceof Error ? error.message : String(error)}`);
      }

      /* At host load 70-100 the offline install outran a fixed 300 s (og#1641, 04:22Z): it gets the build's budget. */
      const buildTimeout = env.OGM_PUBLISH_BUILD_TIMEOUT_MS;
      const install = exec(
        manager,
        recipe
          ? ['ci', '--offline', '--include=dev', '--no-audit', '--no-fund']
          : ['install', '--frozen-lockfile', '--offline'],
        work,
        buildEnv,
        buildTimeout,
        recipe ? 'npminstall' : 'gameinstall',
      );
      if (!install.ok) {
        await failCheck('dependency install');
        throw new CommandError(`${manager} install failed in the worktree:\n${install.failure}`);
      }
      checks.push({ name: 'dependency install', result: 'passed' });
      if (standalone) rmSync(join(game, 'dist'), { recursive: true, force: true });
      const buildArgs = ['run', 'build'];
      if (!recipe && extra.length) buildArgs.push(...(standalone ? extra : ['--', ...extra]));
      const build = exec(manager, buildArgs, game, buildEnv, buildTimeout);
      if (!build.ok) await failCheck(`${manager} run build`);
      if (build.timedOut)
        throw new CommandError(
          `the game's build timed out after ${Math.ceil(buildTimeout / 1000)} s:\n${build.failure}`,
        );
      if (!build.ok) throw new CommandError(`the game's build failed:\n${build.failure}`);
      checks.push({ name: `${manager} run build`, result: 'passed' });
      try {
        rmSync(`${keptCache}.next`, { recursive: true, force: true });
        copyRegularTree(buildEnv.GM_ASSET_CACHE_DIR, `${keptCache}.next`);
        rmSync(keptCache, { recursive: true, force: true });
        renameSync(`${keptCache}.next`, keptCache);
      } catch (error) {
        ctx.err(`asset cache not kept: ${error instanceof Error ? error.message : String(error)}`);
      }
      const dist = join(game, 'dist');
      const validateForkOutput = () => {
        if (!standalone) return;
        assertForkBuildOutput(game, dist);
        assertRegularBuildFiles(dist, 'fork publish builds');
      };
      let productionHash: string;
      const productionSnapshot = join(scratch, 'production-dist');
      try {
        validateForkOutput();
        productionHash = publishBuildHash(dist);
        cpSync(dist, productionSnapshot, { recursive: true, verbatimSymlinks: true });
        for (const file of recipe ? ['assets.lock.json'] : FROM_REPO) {
          const source = join(game, file);
          if (standalone ? !hasForkMetadataFile(game, file, 'publish') : !existsSync(source)) continue;
          mkdirSync(dirname(join(productionSnapshot, file)), { recursive: true });
          if (file === 'manifest.json') stageGameManifest(source, join(productionSnapshot, file));
          else cpSync(source, join(productionSnapshot, file), { verbatimSymlinks: true });
        }
        if (standalone) assertRegularBuildFiles(productionSnapshot, 'fork publish snapshots');
      } catch (error) {
        await failCheck('production snapshot');
        throw new CommandError(
          `cannot snapshot the production build: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      checks.push({ name: 'production snapshot', result: 'passed' });
      /* The SDK plugin records the core release the build used (0.0.0-core.<sha12>) as the manifest's sdk. */
      const coreSha = coreOf(join(productionSnapshot, 'manifest.json'));
      const core = coreSha ? `, core ${coreSha}` : '';

      // The SDK strips its test hooks from published builds. A gm test script needs a test-mode build,
      // while the immutable production snapshot remains outside the game sandbox.
      const needsTestBuild = /^\s*gm\s+test(?:\s|$)/u.test(pkg.scripts.test);
      if (needsTestBuild && recipe && !pkg.scripts['ogm:test-build']) {
        await failCheck('test configuration');
        throw new CommandError('an npm fork using gm test needs an ogm:test-build script');
      }
      if (needsTestBuild && !safePublishTestScript(pkg.scripts.test)) {
        await failCheck('test configuration');
        throw new CommandError('gm test must use the default dist directory and simple arguments');
      }
      let testBuildHash: string | undefined;
      if (needsTestBuild) {
        checks.push({ name: 'test configuration', result: 'passed' });
        if (standalone) rmSync(dist, { recursive: true, force: true });
        const testBuild = exec(
          manager,
          recipe ? ['run', 'ogm:test-build'] : ['exec', 'vite', 'build', '--mode', 'test', '--base=./'],
          game,
          buildEnv,
          buildTimeout,
        );
        if (!testBuild.ok) {
          await failCheck('test-mode build');
          throw new CommandError(`the game's test-mode build failed:\n${testBuild.failure}`);
        }
        checks.push({ name: 'test-mode build', result: 'passed' });
        try {
          validateForkOutput();
        } catch (error) {
          await failCheck('test-mode archive');
          throw error;
        }
        const testArchive = join(scratch, 'test-build.tgz');
        const packed = exec('tar', ['--format=ustar', '-czf', testArchive, '-C', join(game, 'dist'), '.'], workRoot);
        if (!packed.ok) {
          await failCheck('test-mode archive');
          throw new CommandError(`cannot identify the test build: ${tail(packed.err, 3)}`);
        }
        testArtifactSha256 = createHash('sha256').update(readFileSync(testArchive)).digest('hex');
        testBuildHash = publishBuildHash(dist);
      }
      const testReportArgs = standalone && needsTestBuild ? ['--out', join(npmCache, 'test-reports')] : [];
      const testCommand = (args: string[] = []) => [
        'run',
        'test',
        ...(recipe && (args.length || testReportArgs.length) ? ['--'] : []),
        ...args,
        ...testReportArgs,
      ];
      let test = exec(manager, testCommand(), game, buildEnv, buildTimeout, 'gametest');
      /* Timeouts on a saturated host: run the timed-out files once more on one worker with a longer timeout (og#1641, #2276). */
      const load = () => loadavg()[0] ?? 0;
      const saturated = () => hostSaturated(load(), availableParallelism(), env.OGM_PUBLISH_SATURATED_LOAD_PCT);
      if (!test.ok && !test.timedOut && onlyTimeouts(`${test.out}\n${test.err}`) && saturated()) {
        const first = test.failure;
        const files =
          needsTestBuild || !namesTestFiles(pkg.scripts.test)
            ? null
            : failedTestFiles(`${test.out}\n${test.err}`, game);
        /* A `gm test` script takes no vitest flags: it reruns on one worker only. */
        const retryArgs = needsTestBuild
          ? []
          : retryTestArgs(pkg.scripts.test, files, env.OGM_PUBLISH_RETRY_TEST_TIMEOUT_MS);
        ctx.err(
          `the game's tests timed out at host load ${load().toFixed(0)} on ${availableParallelism()} cores; ` +
            `running ${files ? files.join(' ') : 'them'} again on one worker` +
            (retryArgs.length
              ? ` with a ${Math.ceil(env.OGM_PUBLISH_RETRY_TEST_TIMEOUT_MS / 1000)} s default test timeout`
              : ''),
        );
        test = exec(
          manager,
          /* No `--`: pnpm 10 passes it on to the script, and `vitest run -- <files>` then runs every file. */
          testCommand(retryArgs),
          game,
          { ...buildEnv, VITEST_MAX_WORKERS: '1' },
          buildTimeout,
          'gametest',
        );
        /* The longer timeout can run the rerun into the build budget: on a saturated host that is still the host's. */
        if (!test.ok && (test.timedOut || onlyTimeouts(`${test.out}\n${test.err}`)) && saturated()) {
          await failCheck(`${manager} run test`);
          throw new CommandError(
            `inconclusive-host: the game's tests timed out twice at host load ${load().toFixed(0)} on ` +
              `${availableParallelism()} cores; not a game failure, publish again when the host is quieter:\n${first}\n--- on one worker:\n${test.failure}`,
          );
        }
      }
      if (!test.ok) await failCheck(`${manager} run test`);
      if (test.timedOut)
        throw new CommandError(
          `the game's tests timed out after ${Math.ceil(buildTimeout / 1000)} s:\n${test.failure}`,
        );
      if (!test.ok) throw new CommandError(`the game's tests failed:\n${test.failure}`);
      checks.push({ name: `${manager} run test`, result: 'passed' });
      try {
        validateForkOutput();
      } catch (error) {
        await failCheck(needsTestBuild ? 'test build integrity' : 'production build integrity');
        throw error;
      }
      if (needsTestBuild && publishBuildHash(dist) !== testBuildHash) {
        await failCheck('test build integrity');
        throw new CommandError('the game checks changed the test build');
      }
      if (needsTestBuild) {
        checks.push({ name: 'test build integrity', result: 'passed' });
        checkedSizes = ['390x844', '1180x820'];
      }
      if (!needsTestBuild && publishBuildHash(dist) !== productionHash) {
        await failCheck('production build integrity');
        throw new CommandError('the game checks changed the production build');
      }
      const sourceIntegrityProblem = (extraOutput?: string): string | undefined => {
        const currentHead = exec('git', ['rev-parse', 'HEAD'], work);
        const sourceDiff = exec('git', ['diff', '--quiet', 'HEAD', '--'], work);
        const sourcePaths = [
          '--',
          '.',
          `:(exclude)${basename(buildEnv.GM_ASSET_CACHE_DIR)}`,
          ...(standalone ? [':(exclude)node_modules/**', ':(exclude)dist/**'] : []),
          ...(extraOutput ? [`:(top,exclude,literal)${extraOutput}`] : []),
        ];
        const ignoredSource = standalone
          ? exec(
              'git',
              [
                'ls-files',
                '--others',
                '--ignored',
                '--exclude-standard',
                ...sourcePaths,
                ':(exclude)public/a/**',
                ':(exclude)public/assets/**',
              ],
              work,
            )
          : undefined;
        const sourceStatus = exec('git', ['status', '--porcelain', '--untracked-files=all', ...sourcePaths], work);
        if (ignoredSource && (!ignoredSource.ok || ignoredSource.out)) {
          return 'the game checks left ignored files outside dependency, asset, and build output paths';
        }
        if (
          !currentHead.ok ||
          currentHead.out.trim() !== commit ||
          !sourceDiff.ok ||
          !sourceStatus.ok ||
          sourceStatus.out
        ) {
          return 'the game checks changed the source commit or tracked files';
        }
      };
      const sourceProblem = sourceIntegrityProblem();
      if (sourceProblem) {
        await failCheck('source integrity');
        throw new CommandError(sourceProblem);
      }
      checks.push({ name: 'source integrity', result: 'passed' });
      const problems = checkPublishDist(productionSnapshot);
      if (!needsTestBuild) checks.push({ name: 'production build integrity', result: 'passed' });
      checks.push({ name: 'publish artifact', result: problems.length ? 'failed' : 'passed' });
      if (problems.length) {
        await record(checks);
        throw new CommandError(problems[0]!);
      }

      await stageMiniForPublish({
        snapshot: productionSnapshot,
        scratch,
        checkout: work,
        slug: facts.slug,
        ogmrt:
          ctx.env?.OGMRT_BIN ||
          resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../packages/handheld-runtime/build/x86/ogmrt'),
        passCheck: (name) => checks.push({ name, result: 'passed' }),
        failCheck,
        warn: ctx.err,
        exportBundle: (out, args) => {
          const gm = [join(game, 'node_modules', '.bin', 'gm'), join(work, 'node_modules', '.bin', 'gm')].find(
            existsSync,
          );
          if (!gm)
            throw new CommandError(
              'The game has no installed gm CLI. Install a pinned core that supports Mini export.',
            );
          let result = exec('pnpm', ['exec', gm, ...args], game, buildEnv, buildTimeout);
          if (!result.ok && /^Unknown option '--stage-for-publish'\./mu.test(result.err)) {
            // Older pinned cores can still stage packages whose licences allow Shareable exports.
            result = exec(
              'pnpm',
              ['exec', gm, ...args.filter((arg) => arg !== '--stage-for-publish')],
              game,
              buildEnv,
              buildTimeout,
            );
          }
          if (!result.ok) throw new CommandError(result.failure);
          if (
            sourceIntegrityProblem(relative(work, dirname(out))) ||
            publishBuildHash(dist) !== (needsTestBuild ? testBuildHash : productionHash)
          ) {
            throw new CommandError('the Mini export changed the tested source or build');
          }
        },
      });

      stage = mkdtempSync(join(workRoot, `${facts.slug}-stage.`));
      cpSync(productionSnapshot, stage, { recursive: true, verbatimSymlinks: true });
      // The API's unpacker reads ustar only.
      const tar = exec('tar', ['--format=ustar', '-czf', archive, '-C', stage, '.'], workRoot);
      if (!tar.ok) throw new CommandError(`cannot archive the build: ${tail(tar.err, 3)}`);
      const checkId = await record(checks, createHash('sha256').update(readFileSync(archive)).digest('hex'));

      const requestId = `j_${randomUUID()}`;
      const uploadUrl = `${api}/internal/operator/games/${encodeURIComponent(facts.slug)}/builds`;
      const recover = async () => {
        // The request id identifies this exact publish, including a retry after a lost connection.
        const deadline = Date.now() + 20 * 60_000;
        do {
          const check = await request(`${uploadUrl}/${requestId}`, {
            headers: { 'x-ogm-internal': token },
            signal: AbortSignal.timeout(20_000),
          }).catch(() => null);
          if (check?.status === 200) {
            try {
              const result = JSON.parse(check.body) as {
                state?: string;
                buildId?: string | null;
                publishResult?: string;
                skipReason?: string;
                failureReasons?: string[];
              };
              if (result.state === 'done' && result.buildId)
                return {
                  status: 201,
                  body: JSON.stringify({
                    buildId: result.buildId,
                    jobId: requestId,
                    publishResult: result.publishResult,
                    skipReason: result.skipReason,
                  }),
                };
              // A lost connection must still show the gate's refusals (#1786).
              if (result.state === 'failed' && result.failureReasons?.length)
                return {
                  status: 422,
                  body: JSON.stringify({
                    state: 'failed',
                    jobId: requestId,
                    reason: 'auto_publish_failed',
                    errors: result.failureReasons,
                  }),
                };
              if (!result.state || result.state === 'failed' || result.state === 'cancelled') return null;
            } catch {
              return null;
            }
          } else return null;
          if (Date.now() >= deadline) break;
          await new Promise((resolve) => setTimeout(resolve, 2_000));
        } while (Date.now() < deadline);
        return null;
      };
      let upload: { status: number; body: string };
      try {
        upload = await request(uploadUrl, {
          method: 'POST',
          headers: {
            'x-ogm-internal': token,
            'x-gm-sha': commit,
            'x-gm-check-id': checkId,
            'x-gm-request-id': requestId,
            'content-type': 'application/gzip',
          },
          body: readFileSync(archive),
          signal: AbortSignal.timeout(300_000),
        });
      } catch (error) {
        if (!(error instanceof RequestUncertain)) throw error;
        const recovered = await recover();
        if (!recovered) throw error;
        upload = recovered;
      }
      if (upload.status >= 500) upload = (await recover()) ?? upload;
      let answer: Record<string, unknown> = {};
      try {
        answer = JSON.parse(upload.body) as Record<string, unknown>;
      } catch {
        // A non-JSON answer is reported as text below.
      }

      if (upload.status === 201) {
        // Main built and the API holds it, released or not: the index follows main's code.
        if (usedIn && assetsRoot) await saveMain(assetsRoot, usedIn, revParse('refs/remotes/origin/main'), ctx.err);
        const buildId = String(answer.buildId ?? '');
        const coreRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
        const play = `${env.OGM_APP_ORIGIN?.replace(/\/+$/, '') ?? ''}/g/${encodeURIComponent(facts.gameId)}?build=${encodeURIComponent(buildId)}`;
        if (answer.publishResult === 'pending') {
          const result = await new Promise<{ publishResult: string; skipReason?: 'private' }>((done) => {
            const child = spawn(
              process.execPath,
              [
                join(coreRoot, 'ops/bin/ogm-qa-release-check.ts'),
                '--repo',
                coreRoot,
                '--api',
                api,
                '--game',
                facts.gameId,
                '--build',
                buildId,
              ],
              {
                cwd: coreRoot,
                env: { ...childEnv, HOME: home, OGM_INTERNAL_TOKEN: token },
                stdio: ['ignore', 'pipe', 'pipe'],
                timeout: 4_000_000,
              },
            );
            let output = '';
            child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
              output += chunk;
            });
            child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
              ctx.err(chunk.trimEnd());
            });
            const pending = { publishResult: 'pending' };
            child.once('error', () => done(pending));
            child.once('close', (code) => {
              try {
                const result = code === 0 ? JSON.parse(output) : null;
                if (['published', 'skipped', 'failed'].includes(result?.publishResult)) {
                  done({
                    publishResult: result.publishResult,
                    ...(result.skipReason === 'private' ? { skipReason: 'private' } : {}),
                  });
                } else done(pending);
              } catch {
                done(pending);
              }
            });
          });
          answer.publishResult = result.publishResult;
          answer.skipReason = result.skipReason;
        }
        if (answer.publishResult === 'failed') {
          if (ctx.json)
            printJson(ctx, {
              state: 'failed',
              slug: facts.slug,
              gameId: facts.gameId,
              sha: commit,
              buildId,
              jobId: answer.jobId,
              publishResult: 'failed',
            });
          else ctx.err(`release check failed for ${facts.slug} build ${buildId}`);
          return EXIT.failed;
        }
        const awaitingRelease = answer.publishResult === 'pending';
        if (
          !awaitingRelease &&
          answer.publishResult !== 'published' &&
          !(answer.publishResult === 'skipped' && answer.skipReason === 'private')
        ) {
          const outcome = answer.publishResult === 'skipped' ? 'skipped' : 'unknown';
          if (ctx.json)
            printJson(ctx, {
              state: 'done',
              slug: facts.slug,
              gameId: facts.gameId,
              sha: commit,
              buildId,
              jobId: answer.jobId,
              publishResult: outcome,
              ...(coreSha ? { core: coreSha } : {}),
              play,
            });
          else
            ctx.out(
              `built ${facts.repoPath || '.'} at ${commit}: build ${buildId}${core}; automatic release ${outcome}`,
            );
          return EXIT.ok;
        }
        let reviewState: 'posted' | 'existing' | 'waiting' | 'failed' | 'skipped' = 'skipped';
        let reviewRoundId: string | undefined;
        let publishAttention = '';
        let noReviewRecorded = false;
        const retryBase =
          facts.previousBuildSha === commit ? exec('git', ['rev-parse', `${commit}^`], checkout).out.trim() : null;
        const base = facts.lastReviewedSha ?? retryBase ?? facts.previousBuildSha ?? previousOriginMainSha;
        const reviewBodies: string[] = [];
        const missingReviewPrs: string[] = [];
        let sourceTickets: string[] = [];
        let mergedPrCount = 0;
        let changedPrCount = 0;
        if (base && facts.repo.owner && facts.repo.name) {
          const commits = git(['log', '--first-parent', '--reverse', '--format=%H%x09%s', `${base}..${commit}`]);
          if (commits.ok) {
            const commitLines = commits.out.trim().split('\n').filter(Boolean);
            for (const line of commitLines) {
              const [sha, subject] = line.split('\t', 2);
              const number = subject?.match(/(?:Merge pull request #|\(#)(\d+)\)?/u)?.[1];
              if (!number || !sha) continue;
              mergedPrCount += 1;
              /* A standalone game keeps its files at the repository root, so only test paths are left out. */
              const gameChanges = git(['diff', '--name-only', '-z', `${sha}^`, sha, '--', facts.repoPath || '.']);
              if (gameChanges.ok && gameChanges.out.split('\0').every((path) => !path || isTestPath(path))) {
                changedPrCount += 1;
                continue;
              }
              const pr = exec(
                'gh',
                [
                  'pr',
                  'view',
                  number,
                  '--repo',
                  `${facts.repo.owner}/${facts.repo.name}`,
                  '--json',
                  'body,headRefOid,headRefName',
                ],
                checkout,
              );
              if (!pr.ok) {
                missingReviewPrs.push(`#${number} (could not read PR body)`);
                reviewBodies.push('');
                continue;
              }
              let body = '';
              let head = '';
              try {
                const metadata = JSON.parse(pr.out) as { body?: unknown; headRefOid?: unknown; headRefName?: unknown };
                body = typeof metadata.body === 'string' ? metadata.body : '';
                head = typeof metadata.headRefOid === 'string' ? metadata.headRefOid : '';
                if (
                  typeof metadata.headRefName === 'string' &&
                  (/^core-bump\/[a-f0-9]{12}$/u.test(metadata.headRefName) ||
                    (metadata.headRefName === 'executor/core-bump' && /^Automatic core bump to /u.test(body)))
                ) {
                  changedPrCount += 1;
                  continue;
                }
              } catch {
                missingReviewPrs.push(`#${number} (invalid PR metadata)`);
                reviewBodies.push('');
                continue;
              }
              if (/^[a-f0-9]{40}$/u.test(head)) {
                const disposition = await request(
                  `${api}/internal/operator/games/${encodeURIComponent(facts.slug)}/review-change/${number}?sha=${head}`,
                  { headers: { 'x-ogm-internal': token }, signal: AbortSignal.timeout(20_000) },
                ).catch(() => ({ status: 0, body: '' }));
                try {
                  const record = JSON.parse(disposition.body) as {
                    changedPerNotes?: unknown;
                    ticket?: unknown;
                    roundId?: unknown;
                  };
                  const refs = [...body.matchAll(/\b(?:closes?|fixes?|resolves?|refs?)\s+#([1-9]\d*)/giu)].map(
                    (match) => match[1],
                  );
                  const changedOnly =
                    typeof record.ticket === 'string' &&
                    typeof record.roundId === 'string' &&
                    refs.length > 0 &&
                    refs.every((ref) => ref === record.ticket) &&
                    body.split(/\r?\n/u).some((line) => line.trim() === `Changed per notes: ${record.roundId}`);
                  if (disposition.status === 200 && record.changedPerNotes === true && changedOnly) {
                    changedPrCount += 1;
                    continue;
                  }
                } catch {
                  /* fall back to a review */
                }
              }
              reviewBodies.push(body);
              if (parsePrototypeReview(body).disposition === 'missing') missingReviewPrs.push(`#${number}`);
              for (const match of body.matchAll(/\b(?:closes?|fixes?|resolves?|refs?)\s+#([1-9]\d*)/giu))
                sourceTickets.push(match[1]!);
              void sha;
            }
            if (commitLines.length > 0 && mergedPrCount === 0)
              publishAttention = 'Could not identify merged PRs in the published commit range.';
          } else publishAttention = 'Could not inspect the merged commits since the last reviewed build.';
        } else if (!facts.repo.owner || !facts.repo.name)
          publishAttention = 'The game repository is not configured; merged PR review sections could not be checked.';
        else if (!base) publishAttention = 'Could not find a baseline commit for the prototype review range.';
        sourceTickets = [...new Set(sourceTickets)];
        if (sourceTickets.length > 20) {
          sourceTickets = sourceTickets.slice(0, 20);
          publishAttention ||=
            'The publish review references more than 20 source tickets; only the first 20 are attached.';
        }
        const review = mergePrototypeReviews(reviewBodies);
        if (review.disposition === 'none' || (mergedPrCount === changedPrCount && !publishAttention)) {
          const checked = await request(
            `${api}/internal/operator/games/${encodeURIComponent(facts.slug)}/builds/${encodeURIComponent(buildId)}/prototype-review-check`,
            { method: 'POST', headers: { 'x-ogm-internal': token }, signal: AbortSignal.timeout(20_000) },
          ).catch((error: unknown) => ({ status: 0, body: error instanceof Error ? error.message : String(error) }));
          if (checked.status >= 200 && checked.status < 300) noReviewRecorded = true;
          if (checked.status < 200 || checked.status >= 300) {
            const failure = `Published build ${buildId}, but its no-review disposition could not be recorded (HTTP ${checked.status}).`;
            publishAttention = [publishAttention, failure].filter(Boolean).join(' ');
            ctx.err(`attention: ${publishAttention}`);
          }
        } else if (mergedPrCount > 0 || publishAttention) {
          if (review.disposition === 'missing') {
            const prs = missingReviewPrs.length ? missingReviewPrs.join(', ') : 'one or more merged PRs';
            publishAttention ||= `${prs} lack a ## Prototype review section; a fallback review is needed.`;
          }
          const inventories = base ? inventoryPaths.map((path) => git(['show', `${commit}:${path}`])) : [];
          let decisionIds: string[] = [];
          if (inventories.length && inventories.every((inventory) => inventory.ok)) {
            try {
              const [own, shared] = inventories.map(
                (inventory) => JSON.parse(inventory.out) as { id: string; status: string }[],
              );
              const entries = mergeInventory(own!, shared ?? []);
              const statuses = new Map(entries.map((entry) => [entry.id, entry.status]));
              const candidates = review.decisionIds
                .filter((id) => /^[a-z0-9][a-z0-9_-]{0,63}$/u.test(id))
                .filter((id) => ['open', 'asked'].includes(statuses.get(id) ?? ''));
              const preferred = candidates.filter((id) => statuses.get(id) === 'asked');
              const remaining = candidates.filter((id) => statuses.get(id) === 'open');
              const ordered = [...preferred, ...remaining];
              decisionIds = ordered.slice(0, 6);
            } catch {
              publishAttention ||= 'The decision inventory could not be read; weigh-in ids are unavailable.';
            }
          }
          const media: { kind: 'build' | 'clip' | 'still'; ref: string; hasAudio?: boolean; scenario?: string }[] = [
            { kind: 'build', ref: buildId, ...(review.scenario ? { scenario: review.scenario } : {}) },
          ];
          let clipStatus: 'captured' | 'unchecked' = 'unchecked';
          const gamesOrigin = env.OGM_GAMES_ORIGIN?.replace(/\/+$/, '');
          const captureDir = join(workRoot, `${facts.slug}.review-${buildId}`);
          const uploadMedia = async (path: string, mime: 'video/mp4' | 'image/png') => {
            try {
              const uploaded = await request(
                `${api}/internal/operator/games/${encodeURIComponent(facts.slug)}/prototype-reviews/media`,
                {
                  method: 'POST',
                  headers: { 'x-ogm-internal': token, 'content-type': mime },
                  body: readFileSync(path),
                  signal: AbortSignal.timeout(120_000),
                },
              );
              if (uploaded.status !== 201) return null;
              const stored = JSON.parse(uploaded.body) as { hash?: string };
              return stored.hash ?? null;
            } catch {
              return null;
            }
          };
          if (gamesOrigin && !awaitingRelease) {
            try {
              const access = await request(
                `${api}/internal/operator/games/${encodeURIComponent(facts.slug)}/builds/${encodeURIComponent(buildId)}/access`,
                {
                  method: 'POST',
                  headers: { 'x-ogm-internal': token },
                  signal: AbortSignal.timeout(20_000),
                },
              );
              const accessBody = access.status === 200 ? (JSON.parse(access.body) as { url?: unknown }) : {};
              if (typeof accessBody.url !== 'string') throw new Error('draft access unavailable for prototype capture');
              const url = accessBody.url;
              const coreRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
              const qaExecutable = ctx.env?.OGM_QA_GM === 'true' ? 'true' : process.execPath;
              const qaArgs =
                qaExecutable === 'true'
                  ? []
                  : [
                      join(coreRoot, 'packages/gm-cli/dist/index.js'),
                      'qa',
                      'playtest',
                      game,
                      '--all-modes',
                      '--review-clip',
                      '--timeout',
                      '570',
                      '--url',
                      url,
                      '--out',
                      captureDir,
                    ];
              const capture = exec(qaExecutable, qaArgs, work, {}, 600_000);
              if (!capture.ok) {
                /* Say why (core #2363): a bare "capture failed" hid a 600 s timeout on 14 Goblin Cellar publishes. */
                const cause = capture.timedOut ? 'timed out after 600 s' : capture.failure.split('\n').pop()!;
                const lines = `${capture.out}\n${capture.err}`
                  .split('\n')
                  .filter((line) => line.trim() && !/ExperimentalWarning|--trace-warnings/u.test(line));
                ctx.err(`prototype playtest capture: ${cause}\n${lines.slice(-12).join('\n')}`);
                /* Exit 1 with results means the bot found defects; the clip still serves the review. */
                if (!existsSync(join(captureDir, 'playtest.json')))
                  publishAttention ||= `Prototype playtest capture failed for ${facts.slug} (${cause}${lines.length ? `: ${lines.at(-1)!.slice(0, 200)}` : ''}); fallback media will be used.`;
              }
              let clipPath: string | null = null;
              if (existsSync(join(captureDir, 'playtest.json'))) {
                try {
                  const runs = JSON.parse(readFileSync(join(captureDir, 'playtest.json'), 'utf8')) as {
                    clip?: string;
                  }[];
                  const clip = runs.find((run) => run.clip)?.clip;
                  if (clip) clipPath = join(captureDir, clip);
                } catch {
                  /* retain still fallback below */
                }
              }
              if (clipPath && existsSync(clipPath)) {
                const hash = await uploadMedia(clipPath, 'video/mp4');
                if (hash) {
                  media.push({ kind: 'clip', ref: hash, hasAudio: false });
                  clipStatus = 'captured';
                }
              }
              if (clipStatus === 'unchecked') {
                const pngs: string[] = [];
                const visit = (directory: string) => {
                  if (!existsSync(directory)) return;
                  for (const entry of readdirSync(directory, { withFileTypes: true })) {
                    const path = join(directory, entry.name);
                    if (entry.isDirectory()) visit(path);
                    else if (/\.png$/iu.test(entry.name)) pngs.push(path);
                  }
                };
                visit(captureDir);
                for (const still of pngs.slice(0, 15)) {
                  const hash = await uploadMedia(still, 'image/png');
                  if (hash) media.push({ kind: 'still', ref: hash });
                }
              }
            } catch (error) {
              const reason = error instanceof Error ? error.message : String(error);
              ctx.err(`prototype playtest capture failed: ${reason}`);
              publishAttention ||= `Prototype playtest capture failed for ${facts.slug} (${reason.slice(0, 200)}); fallback media will be used.`;
            }
          } else if (!awaitingRelease)
            publishAttention ||= 'The games origin is unavailable; published prototype capture was skipped.';
          if (!awaitingRelease && media.length === 1 && ctx.env?.OGM_QA_GM !== 'true')
            publishAttention ||= `Prototype capture media could not be attached for ${facts.slug}; the playable build is attached without a clip or still.`;
          const bounded = (items: string[], label: string): string[] => {
            const result = [...new Set(items.map((item) => item.slice(0, 240)))].slice(0, 32);
            if (result.length !== items.length || items.some((item) => item.length > 240))
              publishAttention ||= `The publish review's ${label} summary exceeded storage limits and was shortened.`;
            return result;
          };
          const works = bounded(review.works, 'works');
          const limitations = bounded(review.limitations, 'limitations');
          const submission = {
            id: randomUUID(),
            track: 'prototype-publish',
            phase: 'build',
            category: 'gameplay',
            ticket: sourceTickets[0] ?? 'publish',
            ...(sourceTickets.length ? { sourceTickets } : {}),
            sha: commit,
            media,
            question: `Review the published ${facts.slug} build`,
            works,
            limitations: review.disposition === 'missing' ? ['Limitations not stated'] : limitations,
            decisionIds,
            clipStatus,
          };
          const posted = await request(
            `${api}/internal/operator/games/${encodeURIComponent(facts.slug)}/prototype-reviews`,
            {
              method: 'POST',
              headers: { 'x-ogm-internal': token, 'content-type': 'application/json' },
              body: JSON.stringify(submission),
              signal: AbortSignal.timeout(30_000),
            },
          ).catch((error: unknown) => ({ status: 0, body: error instanceof Error ? error.message : String(error) }));
          if (posted.status < 200 || posted.status >= 300) {
            reviewState = 'failed';
            publishAttention = [
              publishAttention,
              `Published build ${buildId}, but prototype review posting failed (HTTP ${posted.status}): ${posted.body}`,
            ]
              .filter(Boolean)
              .join(' ');
          } else {
            try {
              const result = JSON.parse(posted.body) as { id?: string; state?: string; reason?: string };
              if (result.state === 'waiting') {
                /* The API holds the round until a phone play of this build passes; the hook below plays it. */
                reviewState = 'waiting';
                ctx.err(`prototype review waits: ${result.reason ?? 'no passing phone gameplay check yet'}`);
              } else {
                if (typeof result.id !== 'string' || !result.id.trim()) throw new Error('missing round id');
                reviewState = result.state === 'existing' ? 'existing' : 'posted';
                reviewRoundId = result.id;
              }
            } catch {
              reviewState = 'failed';
              publishAttention = [
                publishAttention,
                `Published build ${buildId}, but prototype review posting failed: response contained no round id.`,
              ]
                .filter(Boolean)
                .join(' ');
            }
          }
        }
        if (awaitingRelease) {
          if (publishAttention) ctx.err(`attention: ${publishAttention}`);
          if (ctx.json)
            printJson(ctx, {
              state: 'done',
              slug: facts.slug,
              gameId: facts.gameId,
              sha: commit,
              buildId,
              jobId: answer.jobId,
              publishResult: 'pending',
              prototypeReview: { state: reviewState },
            });
          else ctx.err(`build ${buildId} is staged and awaiting a passing release check`);
          return EXIT.host;
        }
        const hook = join(coreRoot, 'ops/bin/ogm-qa-review-hook');
        const hookArgs = ['--game-publish', facts.slug, buildId, '--api', api, '--repo', coreRoot];
        if (noReviewRecorded) hookArgs.push('--skip-review-check');
        if (publishAttention) hookArgs.push('--attention-message', publishAttention);
        if (ctx.env?.OGM_QA_ATTENTION) hookArgs.push('--attention', ctx.env.OGM_QA_ATTENTION);
        const checked = exec(
          hook,
          hookArgs,
          coreRoot,
          { HOME: home, ...(env.OGM_INTERNAL_TOKEN ? { OGM_INTERNAL_TOKEN: env.OGM_INTERNAL_TOKEN } : {}) },
          9_000_000 /* allow bounded review, boot, and both replay attempts to finish */,
        );
        if (publishAttention) ctx.err(`attention: ${publishAttention}`);
        if (!checked.ok && checked.out.trim() && !ctx.json) ctx.out(checked.out.trim());
        if (checked.ok && checked.out.trim() && !ctx.json && ctx.env?.OGM_QA_GM !== 'true') ctx.out(checked.out.trim());
        if (!checked.ok && !publishAttention)
          ctx.err(`attention: ${checked.err.trim() || `prototype review hook failed for ${buildId}`}`);
        rmSync(join(workRoot, `${facts.slug}.review-${buildId}`), { recursive: true, force: true });
        if (ctx.json) {
          printJson(ctx, {
            state: 'done',
            slug: facts.slug,
            gameId: facts.gameId,
            sha: commit,
            buildId,
            jobId: answer.jobId,
            ...(answer.publishResult === 'skipped' ? { publishResult: 'skipped' } : {}),
            ...(coreSha ? { core: coreSha } : {}),
            play,
            prototypeReview: {
              state: reviewState,
              ...(reviewRoundId ? { roundId: reviewRoundId } : {}),
            },
          });
        } else {
          ctx.out(
            answer.publishResult === 'skipped'
              ? `built ${facts.repoPath || '.'} at ${commit}: build ${buildId}${core}; automatic release skipped`
              : `published ${facts.repoPath || '.'} at ${commit}: build ${buildId}${core}`,
          );
          ctx.out(`play ${play}`);
        }
        // The build is published; an unwritable events file must not turn that into a failure and a re-run.
        if (answer.publishResult === 'published') {
          try {
            ctx.emit('publish.done', { gameId: facts.gameId, sha: commit, buildId });
          } catch (error) {
            ctx.err(
              `published, but the activity event was not written: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
        return EXIT.ok;
      }
      if (upload.status === 422) {
        if (ctx.json)
          printJson(ctx, { state: 'failed', slug: facts.slug, gameId: facts.gameId, sha: commit, ...answer });
        else if (Array.isArray(answer.errors) && answer.errors.length > 0) {
          ctx.err(`not published (${commit}): ${String(answer.reason ?? 'failed')}`);
          for (const line of answer.errors) ctx.err(`  ${String(line)}`);
        } else ctx.err(`not published (${commit}): ${upload.body || 'no answer'}`);
        return EXIT.failed;
      }
      throw new CommandError(`the API answered HTTP ${upload.status}: ${upload.body || 'no answer'}`);
    } finally {
      if (stage) rmSync(stage, { recursive: true, force: true });
      if (flags.keep === true) {
        ctx.err(`kept the worktree at ${work} and the archive at ${archive}`);
      } else {
        // Deleting the directory and pruning drops the worktree as `worktree remove --force` would.
        rmSync(scratch, { recursive: true, force: true });
        sandbox.workspace = '';
        git(['worktree', 'prune']);
        rmSync(archive, { force: true });
      }
    }
  },
};
