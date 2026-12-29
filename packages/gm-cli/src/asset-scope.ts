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

import { CommandError, UsageError } from './command.js';
import { AmbiguousGameError, gameDir, workspaceRoot } from './outbox.js';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

function namedGameFolder(cwd: string, root: string, slug: string): string {
  const named = join(root, 'games', slug);
  if (existsSync(named)) return named;
  if (basename(root) === slug && existsSync(join(root, 'gm.manifest.json'))) return root;
  try {
    const current = gameDir(cwd, root);
    if (basename(current) === slug && existsSync(join(current, 'gm.manifest.json'))) return current;
  } catch (error) {
    if (!(error instanceof AmbiguousGameError)) throw error;
  }
  return cwd;
}

/**
 * A game's asset scope file, `docs/<slug>/assets.scope.json` beside its allowlist (#2382). `game` names the game
 * from anywhere in the workspace; without it the current game folder is used.
 */
export function assetScopeLocation(cwd: string, game?: string): { file: string; slug: string; folder: string } {
  const root = workspaceRoot(cwd);
  const current = game === undefined ? gameDir(cwd, root) : undefined;
  const slug = game ?? (current && existsSync(join(current, 'gm.manifest.json')) ? basename(current) : undefined);
  if (slug === undefined)
    throw new UsageError('not inside a game workspace', 'run gm from a game folder or pass --game <slug>');
  if (!SLUG.test(slug)) throw new UsageError('invalid game slug', 'pass --game <slug>, e.g. --game goblin-cellar');
  const file = join(root, 'docs', slug, 'assets.scope.json');
  for (const path of [join(root, 'docs'), join(root, 'docs', slug), file]) {
    try {
      if (lstatSync(path).isSymbolicLink()) throw new CommandError(`asset scope path is a symbolic link: ${path}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return { file, slug, folder: current ?? namedGameFolder(cwd, root, slug) };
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
