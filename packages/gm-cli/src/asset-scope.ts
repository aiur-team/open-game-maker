import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { readToolsPack, scopeTags, TOOLS_PACK } from '@ogm/asset-cards/catalogue-search';
import {
  AssetScope,
  resolveAssetScope,
  serializeAssetScope,
  type AssetScopePack,
  type ResolvedAssetScope,
} from '@ogm/contracts';
import { overlayDirectory } from '@ogm/contracts/overlay-layout';

import { CommandError, UsageError } from './command.js';
import { gameDir, hasRootGame, workspaceRoot } from './outbox.js';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

function namedGameFolder(root: string, slug: string): string {
  const named = join(root, 'games', slug);
  if (existsSync(named)) return named;
  /* A game with a repository of its own: the checkout can have any name. */
  if (hasRootGame(root)) return root;
  throw new UsageError(
    `no game called ${slug} in this workspace`,
    'pass --game <slug>, the name of its folder in games/',
  );
}

/**
 * A game's asset scope file, `assets.scope.json` beside its asset lock (#2382). `game` names the game from anywhere in
 * the workspace; without it the current game folder is used.
 */
export function assetScopeLocation(cwd: string, game?: string): { file: string; slug: string; folder: string } {
  const root = workspaceRoot(cwd);
  if (game !== undefined && !SLUG.test(game))
    throw new UsageError('invalid game slug', 'pass --game <slug>, e.g. --game goblin-cellar');
  const folder = game === undefined ? gameDir(cwd, root) : namedGameFolder(root, game);
  const metadata = folder === root ? (overlayDirectory(root) ?? root) : folder;
  if (game === undefined && !existsSync(join(metadata, 'gm.manifest.json')))
    throw new UsageError('not inside a game workspace', 'run gm from a game folder or pass --game <slug>');
  const file = join(metadata, 'assets.scope.json');
  for (const path of [metadata, file]) {
    try {
      if (lstatSync(path).isSymbolicLink()) throw new CommandError(`asset scope path is a symbolic link: ${path}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return { file, slug: game ?? basename(folder), folder };
}

/** The scope inside the current game, or undefined outside a game workspace. */
export function currentAssetScopeLocation(cwd: string): ReturnType<typeof assetScopeLocation> | undefined {
  try {
    return assetScopeLocation(cwd);
  } catch (error) {
    if (error instanceof UsageError) return undefined;
    throw error;
  }
}

/** The saved scope, or undefined when the game has none. */
export function readAssetScope(file: string): AssetScope | undefined {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    return AssetScope.parse(JSON.parse(text));
  } catch {
    throw new CommandError(`invalid asset scope: ${file}`);
  }
}

export function writeAssetScope(file: string, scope: AssetScope): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = join(dirname(file), `.assets.scope.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, serializeAssetScope(scope), { flag: 'wx' });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** Artist, styles and sub-packs for catalogued packs and the local tools pack. */
export async function catalogScopePacks(assetsRoot: string): Promise<AssetScopePack[]> {
  const file = join(assetsRoot, 'catalog.json');
  const parsed = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { packs?: unknown }) : {};
  const entries: unknown[] = Array.isArray(parsed.packs) ? parsed.packs : [];
  const strings = (value: unknown) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined;
  const packs = entries.flatMap((raw) => {
    if (typeof raw !== 'object' || raw === null) return [];
    const pack = raw as Record<string, unknown>;
    if (typeof pack.id !== 'string') return [];
    return [
      {
        id: pack.id,
        ...scopeTags({
          id: pack.id,
          vendor: typeof pack.vendor === 'string' ? pack.vendor : undefined,
          artist: typeof pack.artist === 'string' ? pack.artist : undefined,
          styles: strings(pack.styles),
          subpacks: strings(pack.subpacks),
        }),
      },
    ];
  });
  if (!packs.some((pack) => pack.id === TOOLS_PACK)) {
    const tools = await readToolsPack(assetsRoot);
    if (tools) packs.push({ id: tools.id, ...scopeTags(tools) });
  }
  return packs;
}

/** A saved scope for one search, and the wider one in which tools are found. */
export function searchScopes(
  saved: AssetScope,
  packs: AssetScopePack[],
): { scope: ResolvedAssetScope; toolScope: ResolvedAssetScope } {
  // Art-pack inclusions do not prevent discovering tools. Explicit tool selections and exclusions still win.
  const included = saved.include;
  const hasInclusions = Object.values(included).some((ids) => ids.length > 0);
  const selectedTools =
    included.packs.includes(TOOLS_PACK) || included.subpacks.some((id) => id.startsWith(`${TOOLS_PACK}/`));
  const discoveryScope =
    hasInclusions && !selectedTools
      ? { ...saved, include: { ...included, packs: [...included.packs, TOOLS_PACK] } }
      : saved;
  return { scope: resolveAssetScope(saved, packs), toolScope: resolveAssetScope(discoveryScope, packs) };
}
