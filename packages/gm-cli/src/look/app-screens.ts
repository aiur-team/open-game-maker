import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { CommandError } from '../command.js';
import { SCREEN } from './screens.js';

export const APP_INVENTORY = 'apps/web/design-parity/screens.json';

export type AppScreen = {
  source: string;
  route: string;
  fixture: string;
  implementation: string[];
  resources: string[];
  pendingDesignUpdate?: string;
  viewports?: string[];
  fonts: string[];
  parts?: Record<string, { design: string; live: string }>;
  /** Which page to compare: its name in a `design.json`, or its selector on a board that draws several side by side. */
  page?: string;
  /** The part to compare, when the design is approved for that part alone. Without it the whole frame counts. */
  only?: string;
  /** The box that the parts are measured from, when the app shows it at another place on its page. */
  from?: { design: string; live: string };
  /** The pictures Kevin approved, when his last yes was to a build and not to a board; `{size}` is the viewport. */
  picture?: string;
  /** Why the differences in the screen's `known` list stay, for people; the check does not read it. */
  knownWhy?: string;
};

type Inventory = Record<string, unknown>;

function parse(text: string): Inventory {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || !('screens' in value))
    throw new CommandError('invalid app screen inventory');
  const screens = value.screens;
  if (!screens || typeof screens !== 'object' || Array.isArray(screens)) throw new CommandError('invalid app screens');
  return screens as Inventory;
}

function workspacePath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !isAbsolute(value) &&
    !value.includes('\\') &&
    !value.split('/').some((segment) => segment === '..' || segment === '.')
  );
}

function validateScreens(screens: Inventory): Record<string, AppScreen> {
  const result: Record<string, AppScreen> = {};
  for (const [name, value] of Object.entries(screens)) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new CommandError(`invalid app screen: ${name}`);
    const entry = value as Partial<AppScreen>;
    if (!entry.source) continue;
    if (
      !SCREEN.test(name) ||
      !workspacePath(entry.source) ||
      typeof entry.route !== 'string' ||
      !entry.route.startsWith('/') ||
      entry.route.startsWith('//') ||
      entry.route.includes('\\') ||
      [...entry.route].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
      typeof entry.fixture !== 'string' ||
      !entry.fixture ||
      !Array.isArray(entry.implementation) ||
      !entry.implementation.length ||
      !entry.implementation.every(workspacePath) ||
      !Array.isArray(entry.resources) ||
      !entry.resources.every(workspacePath) ||
      (entry.picture !== undefined && (!workspacePath(entry.picture) || !entry.picture.includes('{size}'))) ||
      (entry.page !== undefined && (typeof entry.page !== 'string' || !entry.page)) ||
      (entry.only !== undefined && !Object.hasOwn(entry.parts ?? {}, entry.only)) ||
      (entry.from !== undefined &&
        (!entry.only || typeof entry.from?.design !== 'string' || typeof entry.from.live !== 'string')) ||
      (entry.pendingDesignUpdate !== undefined &&
        (typeof entry.pendingDesignUpdate !== 'string' || !entry.pendingDesignUpdate.trim())) ||
      !Array.isArray(entry.fonts) ||
      !entry.fonts.every((font) => typeof font === 'string' && font.length > 0)
    )
      throw new CommandError(`invalid app screen: ${name}`);
    result[name] = entry as AppScreen;
  }
  return result;
}

/** Screens without a source are deliberately ignored; an incomplete designed screen is an error. */
export function appScreens(root: string): Record<string, AppScreen> {
  const path = resolve(root, APP_INVENTORY);
  return existsSync(path) ? validateScreens(parse(readFileSync(path, 'utf8'))) : {};
}

function inventoryAt(root: string, revision: string): Inventory | null {
  const entry = execFileSync('git', ['ls-tree', '-z', revision, '--', APP_INVENTORY], {
    cwd: root,
    encoding: 'utf8',
  });
  if (!entry) return null;
  return parse(
    execFileSync('git', ['show', `${revision}:${APP_INVENTORY}`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }),
  );
}

/** Select entries individually so unrelated changes to the inventory do not run every screen. */
export function touchedAppScreens(root: string, base: string): { app: true; screen: string }[] {
  const after = inventoryAt(root, 'HEAD');
  const screens = validateScreens(after ?? {});
  const mergeBase = execFileSync('git', ['merge-base', base, 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  // A move out of a declared path must count as a deletion as well as an addition.
  const changed = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', mergeBase, 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean);
  let before: Inventory | null = null;
  if (changed.includes(APP_INVENTORY)) {
    before = inventoryAt(root, mergeBase);
  }
  if (before && !after) throw new CommandError('app screen inventory was removed');
  const matches = (path: string, declared: string) =>
    path === declared || (declared.endsWith('/') && path.startsWith(declared));
  const matchesImplementation = (path: string, declared: string) =>
    matches(path, declared) &&
    (path === declared || (!/(?:^|\/)__tests__\//.test(path) && !/\.(?:test|spec)\.[^/]+$/.test(path)));
  return Object.entries(screens)
    .filter(([name, entry]) => {
      if (changed.includes(APP_INVENTORY) && JSON.stringify(before?.[name]) !== JSON.stringify(entry)) return true;
      return changed.some(
        (path) =>
          [entry.source, ...entry.resources].some((declared) => matches(path, declared)) ||
          entry.implementation.some((declared) => matchesImplementation(path, declared)),
      );
    })
    .map(([screen]) => ({ app: true as const, screen }))
    .sort((a, b) => a.screen.localeCompare(b.screen));
}
