import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { WORKSPACE_ROOT } from './files.js';
import type { Role } from './roles.js';

// Kind of work → the labels that load its skills (core #1627). Lives beside roles.md so a game's installed pack has it.
export const CAPABILITIES_PATH = 'gm-core/references/capabilities.json';

export type Kind = { kind: string; labels: string[]; match: string[]; why?: string; evidence?: string };
export type Route = { kind: string; labels: string[]; hits: string[] };

export function readCapabilities(skillsRoot = join(WORKSPACE_ROOT, 'skills')): Kind[] {
  return parseCapabilities(readFileSync(join(skillsRoot, CAPABILITIES_PATH), 'utf8'));
}

export function parseCapabilities(content: string): Kind[] {
  const doc = JSON.parse(content) as { v?: unknown; kinds?: unknown };
  if (doc.v !== 1 || !Array.isArray(doc.kinds))
    throw new Error(`${CAPABILITIES_PATH}: expected { v: 1, kinds: [...] }`);
  return doc.kinds as Kind[];
}

/** Problems with the table: a label no mapping loads, a kind with no labels or words, a word claimed twice. */
export function checkCapabilities(kinds: Kind[], roles: Role[], otherLabels: string[]): string[] {
  const known = new Set([...roles.map((role) => role.label), ...otherLabels]);
  const problems: string[] = [];
  const owner = new Map<string, string>();
  for (const kind of kinds) {
    if (kind.labels.length === 0) problems.push(`${kind.kind}: no labels`);
    if (kind.match.length === 0) problems.push(`${kind.kind}: no match words`);
    for (const label of kind.labels)
      if (!known.has(label)) problems.push(`${kind.kind}: ${label} is not a mapped label`);
    for (const word of kind.match) {
      const key = word.toLowerCase();
      const first = owner.get(key);
      if (first) problems.push(`${kind.kind}: "${word}" is already ${first}'s`);
      else owner.set(key, kind.kind);
    }
  }
  return problems;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Whole words, case-insensitive, plural `s`/`es` allowed: "menus" hits "menu", "hudson" never hits "hud".
function hits(text: string, words: string[]): string[] {
  return words.filter((word) => new RegExp(`(?<![a-z0-9])${escape(word)}(?:e?s)?(?![a-z0-9])`, 'i').test(text));
}

/** Every kind the ask reads as, most word hits first (table order breaks ties). */
export function routeAsk(text: string, kinds: Kind[]): Route[] {
  return kinds
    .map((kind, order) => ({ kind: kind.kind, labels: kind.labels, hits: hits(text, kind.match), order }))
    .filter((route) => route.hits.length > 0)
    .sort((a, b) => b.hits.length - a.hits.length || a.order - b.order)
    .map(({ kind, labels, hits: words }) => ({ kind, labels, hits: words }));
}

/** The labels to add, each once, in route order. */
export function routeLabels(routes: Route[]): string[] {
  return [...new Set(routes.flatMap((route) => route.labels))];
}

const MAX_ROLES = 3;

/**
 * The area of the best match and up to three roles, with the routes behind them. A word too broad for a role
 * ("prettier") is on a kind that has only an area; it counts when nothing names a role.
 */
export function suggestLabels(routes: Route[], roles: Role[]): { area: string; labels: string[]; routes: Route[] } {
  const areaOf = (label: string) => roles.find((role) => role.label === label)?.area;
  const clear = routes.filter((route) => route.labels.some(areaOf));
  if (clear.length === 0) {
    const area = routes[0]!.labels[0]!;
    return { area, labels: [area], routes: routes.slice(0, 1) };
  }
  const area = clear[0]!.labels.map(areaOf).find((found) => found !== undefined)!;
  const all = routeLabels(clear);
  const taken = all.filter(areaOf).slice(0, MAX_ROLES);
  const shown = clear.filter((route) => route.labels.some((label) => taken.includes(label)));
  const other = routeLabels(shown).filter((label) => !areaOf(label));
  const labels = all.filter((label) => taken.includes(label) || other.includes(label));
  return { area, labels: [area, ...labels], routes: shown };
}
