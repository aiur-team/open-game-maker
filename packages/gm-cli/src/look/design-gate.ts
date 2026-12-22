import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { isStandaloneGame } from '../game-workspace.js';
import { DECISIONS, reviewScreens } from './screens.js';

/*
 * Mock -> prototype gates (#2064). Kevin, 2026-12-05: "make sure these new gates don't slow down or block unrelated
 * tickets, only prototypes that have mocks already". So every check here first decides whether the work claims an
 * approved design; anything that does not passes untouched.
 */

const DESIGN_LINE = /^Design:[ \t]*\S/m;
const SOURCE_PATH = /(?:games\/[a-z0-9][a-z0-9-]*\/design|docs\/design|prototypes\/ui)\/[^\s`'"()<>[\]#]+/g;
const STANDALONE_SOURCE_PATH = /(?<![\w/.-])(?:\.\/)?design\/[^\s`'"()<>[\]]+/g;

export type GateResult =
  { applies: false } | { applies: true; ok: true; sources: string[] } | { applies: true; ok: false; reason: string };

/**
 * A ticket claims an approved design when it carries `design:approved`, or when it is a UI or design ticket at the
 * build or polish rung (which implements an approved prototype by definition). Nothing else is gated.
 */
export function claimsDesign(labels: string[]): boolean {
  const names = labels.map((label) => label.toLowerCase());
  if (names.includes('design:approved')) return true;
  return (
    names.some((name) => name === 'role:ui' || name === 'role:design') &&
    names.some((name) => name === 'phase:build' || name === 'phase:polish')
  );
}

/** Dispatch gate: a ticket claiming a design needs a `Design:` line and an exported source that exists under `root`. */
export function designGate(root: string, labels: string[], body: string): GateResult {
  if (!claimsDesign(labels)) return { applies: false };
  if (!DESIGN_LINE.test(body)) return { applies: true, ok: false, reason: 'no Design: line in the ticket' };
  const named = [
    ...new Set(
      [
        ...(body.match(SOURCE_PATH) ?? []),
        ...(isStandaloneGame(root) ? (body.match(STANDALONE_SOURCE_PATH) ?? []) : []),
      ].map((path) => path.replace(/^\.\//, '').replace(/[.,;:]+$/, '')),
    ),
  ];
  if (!named.length)
    return {
      applies: true,
      ok: false,
      reason: 'no exported design source path (games/<slug>/design/<screen>/ or docs/design/<feature>/) in the ticket',
    };
  const sources = named.filter((path) => {
    if (path.split('/').some((segment) => segment === '.' || segment === '..')) return false;
    const full = resolve(root, path);
    if (relative(root, full).startsWith('..') || !existsSync(full)) return false;
    return statSync(full).isFile() || readdirSync(full).length > 0;
  });
  if (!sources.length)
    return { applies: true, ok: false, reason: `design source not in the repository: ${named.join(', ')}` };
  return { applies: true, ok: true, sources };
}

function screensAt(root: string, rev: string, path: string): Record<string, unknown> {
  try {
    const text = execFileSync('git', ['show', `${rev}:${path}`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return ((JSON.parse(text) as { screens?: Record<string, unknown> }).screens ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Merge gate scope: the screens with an approved design source (`source` in review/decisions.json) that the change
 * from `base` to HEAD touches. A screen is touched when its decisions entry, target or design export changes, or a
 * changed game file names the screen as a path segment or file stem (`ui/versus-play/`, `versus-play.ts`). A deleted file
 * touches a screen only when it is the screen's source, target or export.
 */
export function touchedDesignScreens(root: string, base: string): { game: string; screen: string }[] {
  const diff = (filter: string) =>
    execFileSync('git', ['diff', '--name-only', `--diff-filter=${filter}`, base, 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean);
  /* #2350: deleting review media under `review/149/select/` says nothing about the select screen; only a deleted
     source, target or export file does. */
  const kept = diff('d'),
    deleted = new Set(diff('D')),
    changed = [...kept, ...deleted];
  const games = [...new Set(changed.map((path) => /^games\/([^/]+)\//.exec(path)?.[1]).filter(Boolean))] as string[];
  const touched: { game: string; screen: string }[] = [];
  for (const slug of games.sort()) {
    const game = resolve(root, 'games', slug);
    if (!existsSync(resolve(game, DECISIONS))) continue;
    const screens = reviewScreens(game).filter((screen) => screen.source);
    if (!screens.length) continue;
    const prefix = `games/${slug}/`;
    const mine = changed.filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length));
    const decisions = DECISIONS.split(sep).join('/');
    const before = mine.includes(decisions) ? screensAt(root, base, prefix + decisions) : null;
    const after = before ? screensAt(root, 'HEAD', prefix + decisions) : null;
    const local = (path: string) => relative(game, resolve(game, path)).split(sep).join('/');
    for (const screen of screens) {
      const source = local(screen.source!),
        target = screen.target ? local(screen.target) : undefined,
        exportDir = dirname(source);
      const hit =
        (before && JSON.stringify(before[screen.name]) !== JSON.stringify(after![screen.name])) ||
        mine.some(
          (path) =>
            path === source ||
            path === target ||
            (exportDir !== '.' && path.startsWith(`${exportDir}/`)) ||
            (!deleted.has(prefix + path) &&
              (path.split('/').slice(0, -1).includes(screen.name) || basename(path).split('.')[0] === screen.name)),
        );
      if (hit) touched.push({ game: slug, screen: screen.name });
    }
  }
  return touched;
}
