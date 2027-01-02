import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { AssetsLockSchema, gameManifestSchema, renderCredits, type AssetsLock } from '@ogm/contracts';
import {
  isVerifiedAssetSources,
  LIBRARY_INVENTORY_FILE,
  type InventoryHostVerification,
  type LibraryVerification,
} from '@ogm/asset-cards';

import type { CorePinBundle } from './core-pin.js';
import { renderDaemonFiles } from './daemon-files.js';
import { fill, isExecutable, readTemplate, WORKSPACE_ROOT } from './files.js';
import { AGENTS_INDEX, CLAUDE_MD } from './own-game.js';
import { LABELS, type TemplateLabel } from './labels.js';
import { checkedVendoredFiles } from './vendored-files.js';
import { checkedStandaloneInventory } from './standalone-inventory.js';
import { derivativeFailures, type DerivativeSource } from './derivative-rights.js';
import { overlayFiles, overlayVendoredFiles, validateOverlayUpstream } from './standalone-overlay.js';

export type FileMode = '100644' | '100755' | '120000';
// A `120000` entry is a symlink whose content is its relative target.
export type TemplateFile = { path: string; content: string; mode?: FileMode };
export type RepoTemplate = { files: TemplateFile[]; labels: TemplateLabel[]; requiredChecks: string[] };
export type TemplateCtx = { gameId: string; owner: string; visibility: 'public' | 'private' };
export type Engine = '2d' | '3d' | 'multiplayer';

export const REQUIRED_CHECKS = ['ci / required', 'ogm/boundary'] as const;
const REF = /^game-(2d|3d|multiplayer)@1$/;

export function parseTemplateRef(ref: string): Engine {
  const match = REF.exec(ref);
  if (!match) throw new Error(`unknown template ref: ${ref}`);
  return match[1] as Engine;
}

/** With `coreSha`, the starter is the one of that core commit, so it fits the packages the game gets (#5211). */
export function renderRepoTemplate(
  ref: string,
  ctx: TemplateCtx,
  root: string = WORKSPACE_ROOT,
  coreSha?: string,
): RepoTemplate {
  const engine = parseTemplateRef(ref);
  const values = { gameId: ctx.gameId, index: AGENTS_INDEX };
  const scaffoldFiles = coreSha ? scaffoldAt(engine, root, coreSha) : scaffold(engine, root, values);
  const scaffoldPaths = new Set(scaffoldFiles.map((file) => file.path));

  const files: TemplateFile[] = [
    ...(!scaffoldPaths.has('.github/pull_request_template.md')
      ? [{ path: '.github/pull_request_template.md', content: readTemplate('pull_request_template.md') }]
      : []),
    { path: '.github/workflows/ci.yml', content: readTemplate('ci.yml') },
    { path: '.github/workflows/ticket-roles.yml', content: readTemplate('ticket-roles.yml') },
    { path: 'AGENTS.md', content: fill(readTemplate('AGENTS.md'), values) },
    { path: 'CLAUDE.md', content: CLAUDE_MD },
    ...(!scaffoldPaths.has('README.md')
      ? [{ path: 'README.md', content: fill(readTemplate('README.md'), values) }]
      : []),
    { path: '.gitignore', content: readTemplate('gitignore') },
    ...scaffoldFiles,
  ];

  const seen = new Set<string>();
  for (const file of files) {
    if (seen.has(file.path)) throw new Error(`template renders ${file.path} twice`);
    seen.add(file.path);
  }
  return {
    files: files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    labels: LABELS.map((label) => ({ ...label })),
    requiredChecks: [...REQUIRED_CHECKS],
  };
}

/** `templates/game-<engine>/` as it was at a core commit. Throws when this checkout doesn't have the commit. */
function scaffoldAt(engine: Engine, root: string, sha: string): TemplateFile[] {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  const dir = `templates/game-${engine}`;
  const files = git('ls-tree', '-r', '-z', `${sha}:${dir}`)
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const [info, path] = entry.split('\t') as [string, string];
      const mode = info.split(' ')[0] as FileMode;
      return { path, content: git('show', `${sha}:${dir}/${path}`), ...(mode === '100644' ? {} : { mode }) };
    });
  if (files.length === 0) throw new Error(`core ${sha} has no ${dir}`);
  return files;
}

// `templates/game-<engine>/` from the workspace when OGM-023/024/055 have landed, else a `gm new`-shaped placeholder.
export function scaffold(engine: Engine, root: string, values: Record<string, string>): TemplateFile[] {
  const dir = join(root, 'templates', `game-${engine}`);
  const paths = existsSync(dir)
    ? execFileSync('git', ['ls-files', '-z', '--cached', '--', '.'], { cwd: dir })
        .toString()
        .split('\0')
        .filter(Boolean)
        .sort()
    : [];
  if (paths.length > 0) {
    return paths.map((path) => ({
      path,
      content: readFileSync(join(dir, path), 'utf8'),
      ...(isExecutable(join(dir, path)) ? { mode: '100755' as const } : {}),
    }));
  }
  return [
    { path: 'package.json', content: fill(readTemplate('scaffold-package.json'), values) },
    { path: 'pnpm-lock.yaml', content: readTemplate('scaffold-pnpm-lock.yaml') },
    { path: '.npmrc', content: readTemplate('npmrc') },
  ];
}

export type StandaloneUpstreamPin = {
  repository: string;
  revision: string;
  /** Directory in the fork that contains the unchanged upstream game. */
  path: string;
  license: string;
  /** Repository-relative paths and their SHA-256 digests. */
  files: Record<string, string>;
};

export type StandaloneCtx = {
  slug: string;
  title: string;
  repo: string;
  port: number;
  pin: CorePinBundle;
  // Licensed blob references or game-owned vendored assets.
  assets?: AssetsLock['assets'];
  vendoredFiles?: Pick<StandaloneFile, 'path' | 'content'>[];
  /** Inventory bytes to commit alongside any vendored files. */
  inventoryText?: string;
  /** Evidence that the complete snapshot matched the current host library. */
  inventoryVerification?: InventoryHostVerification;
  /** Source rights resolved from the host catalogue, never from the submitted asset lock. */
  verifiedSources?: ReadonlyMap<string, DerivativeSource>;
  /** Evidence produced by checking these exact files against the trusted host inventory. */
  libraryVerification?: LibraryVerification;
} & ({ layout?: 'root'; upstream?: never } | { layout: 'overlay'; upstream: StandaloneUpstreamPin });
export type StandaloneFile = { path: string; content: string | Uint8Array; mode?: FileMode };
export type StandaloneTemplate = Omit<RepoTemplate, 'files'> & { files: StandaloneFile[] };

const STANDALONE_FILES = [
  ['.github/pull_request_template.md', 'pull_request_template.md'],
  ['.github/workflows/ci.yml', 'standalone/ci.yml'],
  ['.gitignore', 'standalone/gitignore'],
  ['RIGHTS.md', 'standalone/RIGHTS.md'],
  ['design/design.json', 'standalone/design/design.json'],
  ['eslint.config.mjs', 'standalone/eslint.config.mjs'],
  ['index.html', 'standalone/index.html'],
  ['scripts/bump-core.sh', 'standalone/scripts/bump-core.sh'],
  ['scripts/stage.ts', 'standalone/scripts/stage.ts'],
  ['src/adapter.ts', 'standalone/src/adapter.ts'],
  ['src/main.ts', 'standalone/src/main.ts'],
  ['tests/conformance.test.ts', 'standalone/tests/conformance.test.ts'],
  ['tsconfig.json', 'standalone/tsconfig.json'],
  ['vite.config.ts', 'standalone/vite.config.ts'],
  ['vitest.config.ts', 'standalone/vitest.config.ts'],
] as const;
const UPSTREAM = 'upstream/engine.ts';
const LOCK_FIELDS = 'phase id sha256 path source files license rights credit meta derived_from set added'.split(' ');
const RIGHTS_FIELDS = 'uses audience redistribution attribution'.split(' ');
// The lock is committed, so no string in it names a host path, carries a signed or credentialed URL, or is a token.
const PRIVATE_VALUE =
  /\/(?:home|Users|root)\/|^(?:\/|~\/|\\\\|[a-z]:[\\/])|\bfile:\/|:\/\/(?:[^\s?#]*\?|[^\s#]*#\S*=|[^\s/?#]*@)|gh[pousr]_|github_pat_|oga1\.agt_|PRIVATE KEY/i;
export const CORE_REPOSITORY = 'https://github.com/its-everdred/open-game-maker';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const strings = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];

/** One root-registered game, pinned to the core release in `ctx.pin`, optionally keeping its OGM layer in ogm/. */
export function renderStandaloneTemplate(ctx: StandaloneCtx): StandaloneTemplate {
  const { slug, title, repo, port, pin } = ctx;
  const scripts = pin.manifest.scripts;
  if (
    !scripts ||
    typeof scripts !== 'object' ||
    Array.isArray(scripts) ||
    typeof (scripts as Record<string, unknown>).lint !== 'string' ||
    !(scripts as Record<string, string>).lint?.trim()
  )
    throw new Error('standalone game requires a lint script in its pinned manifest');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 48) throw new Error(`invalid game slug: ${slug}`);
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo)) throw new Error(`invalid repository: ${repo}`);
  if (title.trim() === '') throw new Error('a game needs a title');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`invalid server port: ${port}`);

  const lock = AssetsLockSchema.parse({ version: 1, family: 'any', pov: 'side', assets: ctx.assets ?? [] });
  // The existing credit source distinguishes game-generated and upstream-owned repo files without a new lock field.
  const loose = lock.assets.find(
    (entry) =>
      entry.source !== 'blob' &&
      !(
        entry.source === 'vendored' &&
        entry.id.startsWith('t3:') &&
        entry.rights.redistribution === 'free' &&
        (/^(?:generated|agent-generated|upstream)$/i.test(entry.credit?.source.label ?? '') ||
          ((entry.derived_from?.length ?? 0) > 0 && /^derived from\s+\S/i.test(entry.credit?.source.label ?? '')))
      ),
  );
  if (loose)
    throw new Error(
      `${loose.id}: use blob references or a free game-owned vendored asset with generated/upstream provenance`,
    );
  const verifiedSources = isVerifiedAssetSources(ctx.verifiedSources) ? ctx.verifiedSources : undefined;
  const derivative = derivativeFailures(lock.assets, [], verifiedSources)[0];
  if (derivative) throw new Error(`${derivative.entry.id}: ${derivative.detail}`);
  const extra = lock.assets.flatMap((entry) => [
    ...Object.keys(entry).filter((key) => !LOCK_FIELDS.includes(key)),
    ...Object.keys(entry.rights).filter((key) => !RIGHTS_FIELDS.includes(key)),
  ]);
  if (extra.length || strings(lock.assets).some((value) => PRIVATE_VALUE.test(value))) {
    throw new Error(`asset entries carry private data: ${extra.join(', ') || 'a host path, signed URL or token'}`);
  }

  const overlay = ctx.layout === 'overlay' ? validateOverlayUpstream(ctx.upstream) : undefined;
  if (overlay && strings(overlay).some((value) => PRIVATE_VALUE.test(value)))
    throw new Error('upstream pin carries private data');
  const fixtureEngine = pin.upstream.content;
  const manifest = gameManifestSchema.parse({
    ...JSON.parse(readTemplate('standalone/gm.manifest.json')),
    id: slug,
    title,
  });
  const source = {
    ...(overlay ? { ogmDir: 'ogm' } : {}),
    upstream: overlay ?? {
      repository: CORE_REPOSITORY,
      revision: pin.sha,
      path: pin.upstream.path,
      license: 'CC0-1.0',
      files: { [UPSTREAM]: sha256(fixtureEngine) },
    },
    toolchain: { node: '24.14.0', pnpm: '10.33.0' },
  };

  const rootFiles: StandaloneFile[] = [
    ...STANDALONE_FILES.map(([path, template]) => ({
      path,
      content: readTemplate(template),
      ...(path.endsWith('.sh') ? { mode: '100755' as const } : {}),
    })),
    {
      path: '.aiur/config.example',
      content: fill(readTemplate('standalone/aiur-config.example'), { repo, port: `${port}` }),
    },
    { path: '.aiur/prompt.md.liquid', content: renderDaemonFiles().prompt },
    { path: 'AGENTS.md', content: fill(readTemplate('standalone/AGENTS.md'), { slug, index: AGENTS_INDEX }) },
    { path: 'CLAUDE.md', content: CLAUDE_MD },
    { path: 'CREDITS.md', content: renderCredits(lock) },
    { path: 'assets.lock.json', content: json(lock) },
    { path: 'gm.manifest.json', content: json(manifest) },
    { path: 'package.json', content: json({ ...pin.manifest, name: slug }) },
    { path: 'pnpm-lock.yaml', content: pin.lock },
    { path: 'source.json', content: json(source) },
    { path: UPSTREAM, content: fixtureEngine },
    ...pin.files,
  ];
  const hasVendored = lock.assets.some((entry) => entry.source === 'vendored');
  if (hasVendored) rootFiles.push({ path: LIBRARY_INVENTORY_FILE, content: ctx.inventoryText ?? '' });
  const files = overlay ? overlayFiles(rootFiles) : rootFiles;
  const vendored = checkedVendoredFiles(lock, ctx.vendoredFiles ?? [], files, ctx.libraryVerification);
  files.push(...(overlay ? overlayVendoredFiles(vendored, overlay) : vendored));
  if (hasVendored) checkedStandaloneInventory(lock, ctx.inventoryText, verifiedSources, ctx.inventoryVerification);
  return {
    files: files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    labels: LABELS.map((label) => ({ ...label })),
    requiredChecks: [...REQUIRED_CHECKS],
  };
}
