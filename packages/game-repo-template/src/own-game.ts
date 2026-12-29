import type { PinnedManifest } from './core-pin.js';
import { fill, readTemplate } from './files.js';
import type { TemplateFile } from './repo.js';

type Json = Record<string, unknown>;
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Which skill to open for what, for the AGENTS.md of every game repository. */
export const AGENTS_INDEX = readTemplate('agents-index.md');
/** Claude Code reads CLAUDE.md; every other client reads AGENTS.md. */
export const CLAUDE_MD = '@AGENTS.md\n';

/** An engine template (`templates/game-*`) whose core packages lie in the game instead of a workspace around it. */
export type OwnGame = {
  slug: string;
  manifest: PinnedManifest;
  tsconfig: string;
  /** Each core package's `file:` specifier. */
  core: Record<string, string>;
};

/** The files that make a copied engine template a repository of its own. */
export function renderOwnGame({ slug, manifest, tsconfig, core }: OwnGame): TemplateFile[] {
  const standalone = JSON.parse(readTemplate('standalone/package.json')) as PinnedManifest;
  const pin = (dependencies: Record<string, string> = {}) =>
    Object.fromEntries(Object.entries(dependencies).map(([name, version]) => [name, core[name] ?? version]));
  const { eslint, 'typescript-eslint': typescriptEslint } = standalone.devDependencies!;
  const own = JSON.parse(tsconfig) as Json;
  delete own.extends;
  delete own.references;
  const shared = JSON.parse(readTemplate('instance/tsconfig.base.json')) as Json;
  return [
    {
      path: 'package.json',
      content: json({
        ...manifest,
        name: slug,
        packageManager: standalone.packageManager,
        engines: standalone.engines,
        scripts: { ...(manifest.scripts as Json), lint: 'eslint .' },
        dependencies: pin(manifest.dependencies),
        devDependencies: { ...pin(manifest.devDependencies), eslint, 'typescript-eslint': typescriptEslint },
        // The packages name each other by version; the overrides resolve those to the files in vendor/.
        pnpm: { overrides: core },
      }),
    },
    {
      path: 'tsconfig.json',
      content: json({
        ...own,
        compilerOptions: { ...(shared.compilerOptions as Json), ...(own.compilerOptions as Json) },
      }),
    },
    { path: '.gitignore', content: `${readTemplate('standalone/gitignore')}*.tsbuildinfo\ntest-results/\n` },
    { path: '.github/workflows/ci.yml', content: readTemplate('standalone/ci.yml') },
    { path: 'eslint.config.mjs', content: readTemplate('standalone/eslint.config.mjs') },
    { path: 'AGENTS.md', content: fill(readTemplate('own-game-AGENTS.md'), { slug, index: AGENTS_INDEX }) },
    { path: 'CLAUDE.md', content: CLAUDE_MD },
  ];
}
