import { parse, stringify } from 'yaml';

import type { PinnedManifest } from './core-pin.js';
import { renderDaemonFiles } from './daemon-files.js';
import { fill, readTemplate } from './files.js';
import { INSTANCE_PIN } from './instance-pin-record.js';
import { AGENTS_INDEX, CLAUDE_MD } from './own-game.js';
import type { StandaloneFile } from './repo.js';

type Json = Record<string, unknown>;
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Text files of a game folder of a shared instance repository, and what that repository gave it from outside. */
export type MovedGame = {
  slug: string;
  repo: string;
  /** Reads a file of the game, by its path from the game's folder. */
  read(path: string): string | undefined;
  /** The shared repository's root package.json, lockfile and base tsconfig. */
  shared: { manifest: string; lock: string; tsconfig: string | undefined };
  /** Whether the game's own files name this package. */
  uses(dependency: string): boolean;
};

function gitignore(own: string | undefined): string {
  return [
    readTemplate('standalone/gitignore').trimEnd(),
    '.vitest/',
    '*.tsbuildinfo',
    '# Library files stay on the host. Small game-owned files may be tracked in assets/ or art/.',
    ...'aac flac gif glb gltf jpeg jpg mp3 mp4 ogg png wav webm webp'.split(' ').map((type) => `*.${type}`),
    '!/assets/**',
    '!/art/**',
    '!/design/flow/**',
    ...(own?.trim() ? ["# The game's own rules.", own.trimEnd()] : []),
    '',
  ].join('\n');
}

function manifest(game: MovedGame): PinnedManifest {
  const own = JSON.parse(game.read('package.json') ?? '{}') as PinnedManifest;
  const shared = JSON.parse(game.shared.manifest) as Json;
  const template = JSON.parse(readTemplate('standalone/package.json')) as PinnedManifest;
  const { version, type, scripts } = own;
  const devDependencies = { ...own.devDependencies };
  for (const lint of ['eslint', 'typescript-eslint']) devDependencies[lint] ??= template.devDependencies![lint]!;
  /* The host brings `gm`; a game keeps it only when its own code imports it. */
  if (!game.uses('@ogm/gm-cli')) delete devDependencies['@ogm/gm-cli'];
  return {
    ...own,
    name: game.slug,
    version: version ?? '0.0.0',
    private: true,
    type: type ?? 'module',
    packageManager: shared.packageManager ?? template.packageManager,
    engines: shared.engines ?? template.engines,
    scripts: { lint: 'eslint .', ...(scripts as Json | undefined) },
    devDependencies,
  };
}

/** The game's part of the shared lockfile, so every third-party package keeps the version it was released with. */
function lockfile({ slug, shared }: MovedGame): string {
  /* The archives inside the game's folder move with it. */
  const own = shared.lock.replaceAll(`file:games/${slug}/${INSTANCE_PIN.folder}/`, `file:${INSTANCE_PIN.folder}/`);
  const lock = parse(own) as Json & { importers: Json };
  const importer = lock.importers[`games/${slug}`];
  if (!importer) throw new Error(`the shared lockfile does not list games/${slug}`);
  /* The shared overrides name other core sets; the core pin writes the game's own. */
  delete lock.overrides;
  return stringify({ ...lock, importers: { '.': importer } });
}

function tsconfig({ read, shared }: MovedGame): StandaloneFile[] {
  const text = read('tsconfig.json');
  if (!text) return [];
  const { extends: base, ...own } = JSON.parse(text) as Json;
  if (base !== '../../tsconfig.base.json') return [];
  if (!shared.tsconfig) throw new Error('tsconfig.json extends a file the shared repository does not have');
  const { compilerOptions, ...rest } = JSON.parse(shared.tsconfig) as Json;
  const options = { ...(compilerOptions as Json), ...(own.compilerOptions as Json) };
  return [{ path: 'tsconfig.json', content: json({ ...rest, ...own, compilerOptions: options }) }];
}

/**
 * The files that turn a moved game folder into its own repository, as `renderStandaloneTemplate` lays one out. A file
 * the game already has stays as it is, except for package.json, .gitignore and a tsconfig.json that extends the shared
 * one. The core pin comes after this: `scripts/bump-core.sh` writes vendor/, package.json and the final lockfile.
 */
export function renderMovedGame(game: MovedGame): StandaloneFile[] {
  const { slug, repo, read } = game;
  const own = manifest(game);
  const checkout = (own.scripts as Record<string, string>)['build:checkout'];
  const ci = readTemplate('standalone/ci.yml');
  const agents = fill(readTemplate('standalone/AGENTS.md'), { slug, index: AGENTS_INDEX })
    .replace(/^- `upstream\/` is pinned.*\n/mu, '')
    .replace('This repository is one game;', () => `This repository is one game (context: \`docs/${slug}/\`);`);
  /* A build that stages private files needs the host; `build:checkout` is the game's own build without them. */
  const buildable = (text: string) => (checkout ? text.replace('pnpm run build', 'pnpm run build:checkout') : text);
  const added: StandaloneFile[] = [
    {
      path: '.aiur/config.example',
      content: fill(readTemplate('standalone/aiur-config.example'), { repo, port: '<server-port>' }),
    },
    { path: '.aiur/prompt.md.liquid', content: renderDaemonFiles().prompt },
    { path: '.github/pull_request_template.md', content: readTemplate('pull_request_template.md') },
    { path: '.github/workflows/ci.yml', content: buildable(ci) },
    { path: 'AGENTS.md', content: buildable(agents) },
    { path: 'CLAUDE.md', content: CLAUDE_MD },
    { path: 'RIGHTS.md', content: readTemplate('standalone/RIGHTS.md').replace(/^The fixture engine in .*\n/mu, '') },
    { path: 'eslint.config.mjs', content: readTemplate('standalone/eslint.config.mjs') },
    { path: 'scripts/bump-core.sh', content: readTemplate('standalone/scripts/bump-core.sh'), mode: '100755' },
  ];
  return [
    ...added.filter(({ path }) => read(path) === undefined),
    { path: '.gitignore', content: gitignore(read('.gitignore')) },
    { path: 'package.json', content: json(own) },
    { path: 'pnpm-lock.yaml', content: lockfile(game) },
    ...tsconfig(game),
  ];
}
