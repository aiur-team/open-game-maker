import {
  cpSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';

import { loadFamilies } from '@ogm/asset-cards';
import { canonicalStyleFamily } from '@ogm/contracts';
import { CLAUDE_MD } from '@ogm/game-repo-template';

import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { resolveContainedPath } from '../../context.js';
import {
  CORE_RELEASE_SET_PATH,
  localCoreDependencies,
  readCoreReleaseSet,
  resolveCoreDependencies,
} from '../../core-release-set.js';
import { isEmptyDirectory } from '../../filesystem.js';
import type { SharedAdapter } from '../../instance-pins/new-game.js';
import { repositoryName } from '../../instance-pins/repository.js';
import { AGENTS_MD } from '../../skills/agents-md.js';
import { gmCliVersion, locatePackAdapterPackage, locateSkillPack, locateTemplates } from '../../skills/pack.js';

const TEMPLATES = new Set(['game-2d', 'game-3d', 'game-multiplayer']);
const GAME_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function writeGuidance(gameDir: string): void {
  writeFileSync(join(gameDir, 'AGENTS.md'), AGENTS_MD);
  writeFileSync(join(gameDir, 'CLAUDE.md'), CLAUDE_MD);
}

/** The template may come from the repository `gm new` runs in; a link there would send what is written next elsewhere. */
function assertOwnFiles(gameDir: string): void {
  for (const name of ['package.json', 'tsconfig.json', 'AGENTS.md', 'CLAUDE.md', 'gm.lock.json', 'vendor'])
    if (lstatSync(join(gameDir, name), { throwIfNoEntry: false })?.isSymbolicLink())
      throw new UsageError(`the template's ${name} is a link`, 'hold the file itself in the template');
}

/** Copying a link that leads nowhere fails with a system error, and one that leads to itself can end the process. */
function assertNoBrokenLinks(source: string, folder = source): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) assertNoBrokenLinks(source, path);
    else if (entry.isSymbolicLink() && !existsSync(path))
      throw new UsageError(
        `the template's ${relative(source, path)} is a broken link`,
        'hold the file itself in the template',
      );
  }
}

/** Building an adapter takes seconds, in which the folder found before it can be replaced by a link to elsewhere. */
function assertSameFolder(gamesRoot: string): void {
  if (!lstatSync(gamesRoot, { throwIfNoEntry: false })?.isDirectory() || realpathSync(gamesRoot) !== gamesRoot)
    throw new UsageError(`${gamesRoot} changed while gm new ran`, 'check that it is a folder, then run gm new again');
}

function placeGame(gamesRoot: string, staging: string, destination: string): void {
  assertSameFolder(gamesRoot);
  if (existsSync(destination)) rmdirSync(destination);
  renameSync(staging, destination);
}

function copyTemplate(source: string, destination: string): void {
  for (const entry of readdirSync(source)) {
    cpSync(join(source, entry), join(destination, entry), { recursive: true });
  }
  assertOwnFiles(destination);
}

/** Style ids come from the same registry `gm assets search` reads. Only the instance's own set may be missing there. */
function validateStyle(family: string | undefined, set: string | undefined, mayBeUnlisted = false): void {
  const families = loadFamilies();
  if (family && !families.some((entry) => entry.id === family)) {
    const parent = families.find((entry) => entry.sets.some((entry) => entry.id === family));
    if (parent) {
      throw new UsageError(`"${family}" is a style set, not a family`, `use --family ${parent.id}`);
    }
    throw new UsageError(
      `unknown style family "${family}"`,
      `choose one of ${families.map((entry) => entry.id).join(', ')}`,
    );
  }
  if (!set) return;
  const parent = families.find((entry) => entry.sets.some((entry) => entry.id === set));
  if (!parent && mayBeUnlisted) return;
  if (!parent) {
    throw new UsageError(
      `unknown style set "${set}"`,
      `choose one of ${families.flatMap((entry) => entry.sets.map((entry) => entry.id)).join(', ')}`,
    );
  }
  if (family && parent.id !== family) {
    throw new UsageError(
      `style set "${set}" belongs to family "${parent.id}", not "${family}"`,
      `use --family ${parent.id}`,
    );
  }
}

/** The instance's shared repository, when the operator named one: never a file of the repository `gm new` runs in. */
function sharedRepository(ctx: GmContext, flag: unknown): string | null {
  const name = flag ?? (ctx.env?.OGM_SHARED_REPO || undefined);
  return name === undefined ? null : repositoryName(name, flag === undefined ? 'OGM_SHARED_REPO' : '--instance', 'new');
}

/** The instance's adapter wins over core's of the same name; a set that the instance does not have comes from core. */
async function adapterOfInstance(ctx: GmContext, repository: string, set: string): Promise<SharedAdapter | null> {
  if (!GAME_SLUG.test(set)) return null;
  const { sharedAdapter } = await import('../../instance-pins/new-game.js');
  return sharedAdapter(ctx, repository, set);
}

function adapterVersion(cwd: string, set: string): string {
  const packagePath = locatePackAdapterPackage(cwd, set);
  if (!packagePath) return gmCliVersion();
  const packageJson = JSON.parse(readFileSync(packagePath, 'utf8')) as { name?: unknown; version?: unknown };
  if (packageJson.name !== `@gm/pack-${set}` || typeof packageJson.version !== 'string') {
    throw new Error(`invalid adapter package metadata: ${packagePath}`);
  }
  return packageJson.version;
}

function pinAdapter(gameDir: string, set: string, specifier: string): void {
  const packagePath = join(gameDir, 'package.json');
  const packageJson = JSON.parse(readFileSync(packagePath, 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  packageJson.dependencies = Object.fromEntries(
    Object.entries({ ...(packageJson.dependencies ?? {}), [`@gm/pack-${set}`]: specifier }).sort(([a], [b]) =>
      a.localeCompare(b),
    ),
  );
  writeFileSync(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);
}

async function readPackageJson(path: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function findInstanceGames(start: string): Promise<string | null> {
  let current = resolve(start);
  for (;;) {
    const packagePath = join(current, 'package.json');
    if (existsSync(packagePath)) {
      const packageJson = await readPackageJson(packagePath);
      const instance = (packageJson?.gameMaker as { instance?: unknown } | undefined)?.instance;
      const gamesPath = join(current, 'games');
      const packagesPath = join(current, 'packages');
      if (instance === true && existsSync(join(current, 'pnpm-workspace.yaml'))) {
        const [games, packages] = await Promise.all([
          resolveContainedPath(current, gamesPath).catch(() => null),
          resolveContainedPath(current, packagesPath).catch(() => null),
        ]);
        if (games && packages && statSync(games).isDirectory() && statSync(packages).isDirectory()) return games;
      }
    }
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

type CoreScaffold = {
  /** The release set's core commit, when the instance repository has one. */
  readonly sha: string | null;
  readonly registry: string;
  /** Whether a release set was read: a set without the game's core packages refuses instead of guessing. */
  readonly hasSet: boolean;
  readonly note: string | null;
  /** The release set's specifiers, so a pinned style adapter installs its released version too. */
  readonly packages: Readonly<Record<string, string>>;
};

/**
 * Replaces the staged game's local core dependencies with the released specifiers from the instance
 * repository's version set. A template with no core dependency needs no set unless a style adapter is
 * pinned from it; an instance repository with no set yet keeps the template's workspace links and is told
 * how to get the released ones; a set that does not list a core dependency the template needs refuses
 * rather than scaffolding a game that cannot install.
 */
async function resolveStagedCoreDeps(gameDir: string, instanceRoot: string, needsSet: boolean): Promise<CoreScaffold> {
  const packagePath = join(gameDir, 'package.json');
  const text = readFileSync(packagePath, 'utf8');
  const local = localCoreDependencies(JSON.parse(text) as Record<string, unknown>);
  if (local.length === 0 && !needsSet) {
    return { sha: null, registry: '', hasSet: false, note: null, packages: {} };
  }
  const set = await readCoreReleaseSet(instanceRoot);
  if (set === null) {
    return {
      sha: null,
      registry: '',
      hasSet: false,
      packages: {},
      note:
        local.length === 0
          ? null
          : `note: no ${CORE_RELEASE_SET_PATH} in this instance repository, so ${local.join(', ')} keep the ` +
            "template's workspace link. Run core-release switch --apply from a core checkout to install the " +
            'published core packages instead',
    };
  }
  const { after, resolution } = resolveCoreDependencies(text, set);
  if (resolution.missing.length > 0) {
    throw new UsageError(
      `the release set in ${CORE_RELEASE_SET_PATH} does not list ${resolution.missing.join(', ')}`,
      'run core-release switch --apply from the core checkout to record the current core packages',
    );
  }
  if (after !== text) writeFileSync(packagePath, after);
  return { sha: set.sha, registry: set.registry, hasSet: true, note: null, packages: set.packages };
}

function nameGamePackage(gameDir: string, slug: string): void {
  const packagePath = join(gameDir, 'package.json');
  const packageJson = JSON.parse(readFileSync(packagePath, 'utf8')) as Record<string, unknown>;
  packageJson.name = `@game/${slug}`;
  writeFileSync(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);
}

function removeCoreWorkspaceReferences(gameDir: string): void {
  const tsconfigPath = join(gameDir, 'tsconfig.json');
  if (!existsSync(tsconfigPath)) return;
  const tsconfig = JSON.parse(readFileSync(tsconfigPath, 'utf8')) as {
    references?: Array<{ path?: unknown }>;
  };
  if (!tsconfig.references) return;
  tsconfig.references = tsconfig.references.filter(
    (reference) =>
      typeof reference.path !== 'string' ||
      !/^\.\.\/\.\.\/packages\/(contracts|iframe-bridge|sdk)$/.test(reference.path),
  );
  if (tsconfig.references.length === 0) delete tsconfig.references;
  writeFileSync(tsconfigPath, `${JSON.stringify(tsconfig, null, 2)}\n`);
}

/** Pack camera tags use descriptive names; game locks use the SDK point-of-view IDs. */
const PACK_CAMERA_POV = new Map<string, string>([
  ['isometric', 'iso'],
  ['top-down', 'topdown'],
  ['third-person', 'follow'],
  ['first-person', 'fps'],
  ['3d', 'follow'],
]);

export const command: GmCommand = {
  name: 'new',
  summary: 'add a scaffold-only game to the instance repository',
  usage: '<game-2d|game-3d|game-multiplayer> <slug> [--family id] [--set id [--instance <owner/name>]] [--pov id]',
  example: 'new game-2d my-game --family isometric-2d --set smallscaleint --pov side',
  flags: {
    family: { type: 'string', help: 'record the chosen style-family id' },
    set: { type: 'string', help: 'pin one registered style-set adapter' },
    instance: {
      type: 'string',
      help: "the instance's shared repository, asked for the adapter before core (default OGM_SHARED_REPO)",
    },
    pov: { type: 'string', help: 'record the chosen point-of-view id' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 2) throw new UsageError('gm new needs a template and game slug', 'gm help new');
    if (flags.instance !== undefined && !flags.set)
      throw new UsageError('--instance is where the adapter of --set comes from', 'gm help new');
    const [template, requested] = args;
    if (!TEMPLATES.has(template)) throw new UsageError(`unknown template "${template}"`, 'gm help new');
    if (!GAME_SLUG.test(requested)) {
      throw new UsageError(`invalid game slug "${requested}"`, 'use lower-case letters, numbers, and single hyphens');
    }
    const gamesRoot = await findInstanceGames(ctx.cwd);
    if (!gamesRoot) {
      throw new UsageError('not inside a Game Maker instance repository', 'run gm instance init <dir> first');
    }
    const templates = locateTemplates(ctx.cwd);
    const source = templates ? join(templates, template) : '';
    if (!source || !existsSync(source) || !statSync(source).isDirectory()) {
      throw new UsageError(`template "${template}" is unavailable`, 'install the matching platform template');
    }
    const destination = join(gamesRoot, requested);
    if (existsSync(destination) && !isEmptyDirectory(destination)) {
      throw new UsageError(`destination is not empty: ${destination}`, 'choose an empty directory');
    }
    const family = typeof flags.family === 'string' ? canonicalStyleFamily(flags.family) : undefined;
    const set = typeof flags.set === 'string' ? flags.set : undefined;
    const camera = typeof flags.pov === 'string' ? flags.pov : undefined;
    const pov = camera && camera !== 'undetermined' ? (PACK_CAMERA_POV.get(camera) ?? camera) : undefined;
    const repository = set ? sharedRepository(ctx, flags.instance) : null;
    validateStyle(family, set, repository !== null);
    const shared = set && repository ? await adapterOfInstance(ctx, repository, set) : null;
    if (!shared) validateStyle(family, set);
    if (repository && !shared) ctx.out(`note: ${repository} has no @gm/pack-${set}, so this game takes core's`);
    if (
      set &&
      !shared?.hasSkill &&
      !existsSync(join(locateSkillPack(ctx.cwd, ctx.skillsDir), `gm-set-${set}`, 'SKILL.md'))
    ) {
      throw new UsageError(
        `style set "${set}" has no installed skill`,
        'choose a set supported by this Game Maker installation',
      );
    }

    assertNoBrokenLinks(source);
    assertSameFolder(gamesRoot);
    let core: CoreScaffold;
    const staging = mkdtempSync(join(gamesRoot, '.gm-new-stage-'));
    try {
      copyTemplate(source, staging);
      nameGamePackage(staging, requested);
      removeCoreWorkspaceReferences(staging);
      // The core repository's templates link core sources with workspace:*; an instance repository has
      // no core checkout to link to, so the released specifiers from its version set replace them.
      core = await resolveStagedCoreDeps(staging, dirname(gamesRoot), set !== undefined && !shared);
      // A pinned style adapter installs its released version when the set has one; the local manifest
      // version only applies to a core checkout, where the adapter is a workspace link. A set that lists
      // the game's other core packages but not the adapter cannot install the game, so refuse instead of
      // writing a bare local version no registry serves.
      if (shared) (await import('../../instance-pins/new-game.js')).vendorAdapter(ctx, staging, shared);
      else if (set) {
        const releasedAdapter = core.packages[`@gm/pack-${set}`];
        if (releasedAdapter !== undefined) {
          pinAdapter(staging, set, releasedAdapter);
        } else if (core.hasSet) {
          throw new UsageError(
            `the release set in ${CORE_RELEASE_SET_PATH} does not list @gm/pack-${set}`,
            'run core-release switch --apply from the core checkout to record the current core packages',
          );
        } else {
          pinAdapter(staging, set, adapterVersion(ctx.cwd, set));
        }
      }
      writeGuidance(staging);
      writeFileSync(
        join(staging, 'gm.lock.json'),
        `${JSON.stringify(
          {
            v: 1,
            template,
            ...(family ? { family } : {}),
            ...(set ? { set } : {}),
            ...(pov ? { pov } : {}),
            ...(core.sha === null ? {} : { core: { sha: core.sha, registry: core.registry } }),
            createdAt: new Date().toISOString(),
            gmVersion: gmCliVersion(),
          },
          null,
          2,
        )}\n`,
      );
      placeGame(gamesRoot, staging, destination);
    } finally {
      if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
    }
    if (core.note !== null) ctx.out(core.note);
    ctx.out(
      `created ${destination}. Next: cd ${dirname(gamesRoot)} && pnpm install --offline (refreshes pnpm-lock.yaml; commit it)`,
    );
    ctx.emit('new.create', { game: requested, template, family: family ?? null, set: set ?? null, pov: pov ?? null });
    return EXIT.ok;
  },
};
