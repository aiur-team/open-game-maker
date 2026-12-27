import { existsSync, readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { CommandError, UsageError } from '../command.js';
import { isoPackFacts, type PackFacts } from './facts.js';

/** The installed `package.json` of a package the game depends on. */
function installed(name: string, game: string): string | undefined {
  try {
    return findPackageJSON(name, pathToFileURL(join(game, 'package.json')));
  } catch {
    return undefined;
  }
}

/** The measured facts of a set, from the adapter (`@gm/pack-<set>`) the game itself has installed. */
export async function loadPackFacts(game: string, set: string, usage: string): Promise<PackFacts> {
  const name = `@gm/pack-${set}`;
  const manifest = /^[a-z0-9][a-z0-9-]*$/.test(set) ? installed(name, game) : undefined;
  if (!manifest || !existsSync(manifest))
    throw new UsageError(
      `set "${set}" has no scene facts: ${name} is not installed in ${game}; add it or run pnpm install`,
      usage,
    );
  let adapter: Record<string, unknown>;
  try {
    const { exports } = JSON.parse(readFileSync(manifest, 'utf8')) as { exports: { '.': { import: string } } };
    const entry = pathToFileURL(join(dirname(manifest), exports['.'].import)).href;
    adapter = (await import(/* @vite-ignore */ entry)) as Record<string, unknown>;
  } catch (error) {
    throw new CommandError(`cannot load ${name} of ${game}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const facts = isoPackFacts(set, adapter);
  if (!facts) throw new UsageError(`set "${set}" has no scene facts: ${name} measures no isometric tile`, usage);
  return facts;
}
