import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { loadSupportedGamesCatalog } from '../../external-import/catalog.js';
import { importFlowFlags, isImportFlow, runImportFlow } from '../../external-import/flow-cli.js';
import { forkImport } from '../../external-import/import.js';
import { parseRecipe } from '../../external-import/recipe.js';

const legacyFlags = ['recipe', 'owner', 'name', 'checkout', 'catalog', 'entry', 'release'];

function catalogRelease(cwd: string, { catalog, entry, release }: Record<string, unknown>) {
  if (catalog === undefined && entry === undefined && release === undefined) return undefined;
  if (
    typeof catalog !== 'string' ||
    !catalog ||
    typeof entry !== 'string' ||
    !entry ||
    typeof release !== 'string' ||
    !release
  )
    throw new UsageError('--catalog, --entry and --release are required together', 'gm help games import');
  const data = loadSupportedGamesCatalog(resolve(cwd, catalog));
  const game = data.games.find((game) => game.id === entry);
  if (!game) throw new UsageError('unknown supported game', 'gm games supported --catalog <file>');
  const selected = game.releases.find((candidate) => candidate.version === release);
  if (!selected)
    throw new UsageError(`unknown supported release for ${game.id}`, 'gm games supported <id> --catalog <file>');
  return selected;
}

export const command: GmCommand = {
  name: 'games import',
  summary: 'import a reviewed GitHub source into a private standalone game',
  usage:
    '<url> --slug <slug> --dry-run [--title <title>] [--state-dir <dir>] | ' +
    '(--apply <plan-id> | --resume <run-id> [--from-api]) [--rights <file>] [--host <file>] [--state-dir <dir>] | ' +
    '--recipe <file> --owner <github-owner> --checkout <new-path> [--name <fork-name>] [--catalog <file> --entry <id> --release <version>]',
  flags: {
    ...importFlowFlags,
    recipe: { type: 'string', help: 'operator-reviewed local JSON import recipe' },
    owner: { type: 'string', help: 'GitHub account or organization that will own the fork' },
    name: { type: 'string', help: 'fork repository name (default the upstream name)' },
    checkout: { type: 'string', help: 'new standalone checkout outside any existing repository' },
    catalog: { type: 'string', help: 'local supported-games catalog export' },
    entry: { type: 'string', help: 'supported game ID in the catalog' },
    release: { type: 'string', help: 'exact supported release version from the catalog' },
  },
  async run(ctx, args, flags) {
    if (isImportFlow(args, flags)) {
      if (legacyFlags.some((flag) => flags[flag] !== undefined))
        throw new UsageError('URL imports and recipe forks use separate options', 'gm help games import');
      return runImportFlow(ctx, args, flags);
    }
    if (typeof flags.recipe !== 'string' || typeof flags.owner !== 'string' || typeof flags.checkout !== 'string')
      throw new UsageError('recipe, owner and checkout are required', 'gm help games import');
    const selected = catalogRelease(ctx.cwd, flags);
    let bytes: Buffer;
    try {
      bytes = readFileSync(resolve(ctx.cwd, flags.recipe));
    } catch {
      throw new CommandError('cannot read the import recipe as JSON');
    }
    if (selected && createHash('sha256').update(bytes).digest('hex') !== selected.recipe.sha256)
      throw new CommandError('recipe SHA-256 does not match the selected supported release');
    let input: unknown;
    try {
      input = JSON.parse(bytes.toString('utf8'));
    } catch {
      throw new CommandError('cannot read the import recipe as JSON');
    }
    if (selected) {
      const { upstream } = parseRecipe(input);
      const githubPath = `/${upstream.repository.toLowerCase()}`;
      const url = new URL(selected.upstream.repository);
      const selectedPath = url.pathname.toLowerCase().replace(/\/$/u, '');
      if (
        upstream.revision !== selected.upstream.revision ||
        url.origin !== 'https://github.com' ||
        url.search ||
        url.hash ||
        (selectedPath !== githubPath && selectedPath !== `${githubPath}.git`)
      )
        throw new CommandError('recipe upstream does not match the selected supported release');
    }
    const result = await forkImport(input, flags.owner, resolve(ctx.cwd, flags.checkout), {
      env: ctx.env,
      name: typeof flags.name === 'string' ? flags.name : undefined,
    });
    if (ctx.json) printJson(ctx, result);
    else
      ctx.out(`forked ${result.fork.repository} at ${result.upstream.revision}; build it with gm games import-build`);
    return EXIT.ok;
  },
};
