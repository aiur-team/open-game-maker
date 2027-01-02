import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { APP_ABILITIES, gameAppAbilitiesSchema, type AppAbility } from '@ogm/contracts';

import { CommandError } from './command.js';
import { tellUndeclaredPlay } from './undeclared-play.js';

const KNOWN_ABILITIES: ReadonlySet<string> = new Set(APP_ABILITIES);

function readEnvFile(file: string): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/u)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/u.exec(line);
    if (match) values[match[1]!] = match[2]!.replace(/^(['"])(.*)\1$/u, '$2');
  }
  return values;
}

/** The live public app origin from web.env (`OGM_PUBLIC_APP_ORIGIN`), falling back to `OGM_APP_ORIGIN`. */
export function liveAppOrigin(
  env: Record<string, string | undefined> | undefined,
  home: string,
  fallbackOrigin?: string,
): string | undefined {
  const envDir = env?.OGM_ENV_DIR || join(home, '.config', 'ogm', 'env');
  const web = readEnvFile(join(envDir, 'web.env'));
  const raw = env?.OGM_PUBLIC_APP_ORIGIN || web.OGM_PUBLIC_APP_ORIGIN || fallbackOrigin;
  if (!raw) return undefined;
  try {
    return new URL(raw).origin;
  } catch {
    throw new CommandError(`Cannot publish because the live app address "${raw}" is not a valid URL.`);
  }
}

/** Read and validate `appAbilities` from a built game manifest. */
export function readManifestAppAbilities(manifestPath: string): AppAbility[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch {
    throw new CommandError('Cannot publish because manifest.json is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CommandError('Cannot publish because manifest.json is not a JSON object.');
  }
  const raw = (parsed as { appAbilities?: unknown }).appAbilities;
  if (raw === undefined) return [];
  const checked = gameAppAbilitiesSchema.safeParse(raw);
  if (checked.success) return checked.data;
  if (Array.isArray(raw)) {
    const unknown = raw.find((item): item is string => typeof item === 'string' && !KNOWN_ABILITIES.has(item));
    if (unknown !== undefined) {
      throw new CommandError(`Cannot publish because manifest.json asks for unknown app ability "${unknown}".`);
    }
  }
  throw new CommandError('Cannot publish because manifest.json has an invalid appAbilities list.');
}

/**
 * Read the abilities advertised by the live app at `/ogm-build.json`. An older live app that omits `abilities` (or
 * lacks `/ogm-build.json`) counts as having none.
 */
export async function readLiveAppAbilities(
  origin: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ReadonlySet<string>> {
  const url = `${origin.replace(/\/+$/u, '')}/ogm-build.json`;
  let response: Response;
  try {
    const init = { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(20_000) };
    response = await fetchImpl(url, init);
  } catch (error) {
    const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : 'could not be reached';
    throw new CommandError(`Cannot publish because the live app abilities check ${reason}.`);
  }
  if (response.status === 404) return new Set();
  if (!response.ok) {
    throw new CommandError(`Cannot publish because the live app abilities check returned HTTP ${response.status}.`);
  }
  let marker: unknown;
  try {
    marker = await response.json();
  } catch {
    return new Set();
  }
  if (!marker || typeof marker !== 'object') return new Set();
  const abilities = (marker as { abilities?: unknown }).abilities;
  if (!Array.isArray(abilities)) return new Set();
  return new Set((abilities as unknown[]).filter((item): item is string => typeof item === 'string'));
}

async function verifyAbilities(
  needed: readonly AppAbility[],
  origin: string | undefined,
  fetchImpl?: typeof fetch,
): Promise<void> {
  if (!origin) {
    throw new CommandError(`Cannot publish because no live app address is configured to check ${needed.join(', ')}.`);
  }
  const live = await readLiveAppAbilities(origin, fetchImpl);
  const missing = needed.filter((ability) => !live.has(ability));
  if (missing.length > 0) {
    throw new CommandError(`Cannot publish because the live app does not support ${missing.join(', ')}.`);
  }
}

export async function checkLiveAppAbilities(options: {
  manifestPath: string;
  origin: string | undefined;
  fetchImpl?: typeof fetch;
}): Promise<{ checked: boolean }> {
  const needed = readManifestAppAbilities(options.manifestPath);
  if (needed.length === 0) return { checked: false };
  await verifyAbilities(needed, options.origin, options.fetchImpl);
  return { checked: true };
}

export async function assertPublishAppAbilities(
  manifestPath: string,
  options: {
    env: Record<string, string | undefined> | undefined;
    home: string;
    fallbackOrigin: string | undefined;
    checks: { name: string; result: 'passed' | 'failed' }[];
    failCheck: (name: string) => Promise<void>;
    /** Hears what the manifest leaves out of how the game is started and played. */
    tell?: (line: string) => void;
    fetchImpl?: typeof fetch;
  },
): Promise<void> {
  let checked = false;
  try {
    const needed = readManifestAppAbilities(manifestPath);
    if (options.tell) await tellUndeclaredPlay(manifestPath, options.tell);
    if (needed.length === 0) return;
    checked = true;
    const origin = liveAppOrigin(options.env, options.home, options.fallbackOrigin);
    await verifyAbilities(needed, origin, options.fetchImpl);
    options.checks.push({ name: 'live app abilities', result: 'passed' });
  } catch (error) {
    if (checked || error instanceof CommandError) await options.failCheck('live app abilities');
    throw error;
  }
}
