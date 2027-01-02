import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { matching, phraseIn, type Hit } from './match.js';

/** An external tool, library or service of `gm-core/references/resources.json`. */
export type Resource = {
  name: string;
  link?: string;
  line: string;
  licence: string;
  status: string;
  /** Why it was turned down, or a limit. */
  why?: string;
  /** When it was last looked at. */
  date: string;
  note?: string;
  /** What can be used has both: the roles that reach for it, and what a game maker would say. */
  roles?: string[];
  words?: string[];
  /** Only when it fits no other. */
  engine?: string;
  style?: string;
};
export type Fit = { engine?: string; style?: string };

/* In reach-for order. */
const USABLE = ['preferred', 'in-use', 'available', 'in-bake-off', 'deprioritized'];
const isUsable = ({ status }: Resource) => USABLE.includes(status);

/* A game runs in the browser unless the text names another engine. */
const ENGINE_NAMES = {
  browser: [],
  godot: ['godot'],
  unity: ['unity'],
  unreal: ['unreal'],
  gba: ['gba', 'game boy advance'],
};
export const ENGINES = Object.keys(ENGINE_NAMES);
export const STYLES = ['pixel', 'drawn', '3d'];
const engineIn = (text: string) =>
  Object.entries(ENGINE_NAMES).find(([, names]) => names.some((name) => phraseIn(text, name)))?.[0] ?? 'browser';

/** None in a game whose installed skills are older than the list. */
export function readResources(pack: string): Resource[] {
  const file = join(pack, 'gm-core/references/resources.json');
  if (!existsSync(file)) return [];
  const { sections } = JSON.parse(readFileSync(file, 'utf8')) as { sections: { entries: Resource[] }[] };
  return sections.flatMap(({ entries }) => entries);
}

/** What names no engine or style fits them all; for an entry we only study, or put off, nobody has looked at that. */
function fits(resource: Resource, fit: Fit): boolean {
  return (['engine', 'style'] as const).every(
    (field) =>
      !fit[field] ||
      (resource[field] ? resource[field] === fit[field] : isUsable(resource) || resource.status === 'rejected'),
  );
}

function describe({ line, licence, status, why, link }: Resource): string {
  return `${line} (${status}${why ? `: ${why}` : ''}; ${licence === '?' ? 'check its licence' : licence})${link ? ` ${link}` : ''}`;
}

/**
 * Resources by name, words, line and roles; of those that match as well, the ones for another engine come last. What was
 * rejected shows only when asked for.
 */
export function searchResources(resources: Resource[], words: string[], fit: Fit = {}, rejected = false) {
  const shown = resources.filter((resource) => fits(resource, fit) && (rejected || resource.status !== 'rejected'));
  const engine = fit.engine ?? engineIn(words.join(' '));
  const isForeign = (hit: { engine?: string }) => Number(hit.engine !== undefined && hit.engine !== engine);
  return matching(shown, words, (resource) => ({
    hit: {
      ...resource,
      tags: resource.words,
      kind: 'resource',
      description: describe(resource),
    } satisfies Hit & Record<string, unknown>,
    fields: [
      [resource.name, 3],
      [(resource.words ?? []).join(' '), 3],
      [[resource.line, resource.style].join(' '), 1],
      [(resource.roles ?? []).join(' '), 1],
    ],
  })).sort((a, b) => b.words - a.words || isForeign(a) - isForeign(b));
}

/**
 * The best three tools for a ticket, one line each, for the text its agent starts with (#5196). Only what has a whole
 * phrase of the title counts, so a ticket that asks for nothing we have a tool for gets no lines.
 */
export function resourceLines(resources: Resource[], title: string, labels: string[]): string[] {
  const roles = labels.filter((label) => label.startsWith('role:'));
  const engine = engineIn(title);
  const found = resources
    .filter((resource) => isUsable(resource) && fits(resource, { engine }))
    .filter((resource) => roles.length === 0 || resource.roles!.some((role) => roles.includes(role)))
    .map((resource) => ({
      resource,
      said: Math.max(...resource.words!.map((phrase) => phraseIn(title, phrase))),
      style: resource.style && phraseIn(title, resource.style) ? 1 : 0,
      own: engine !== 'browser' && resource.engine === engine ? 1 : 0,
    }))
    .filter(({ said }) => said > 0)
    .sort(
      (a, b) =>
        b.said - a.said ||
        b.own * 2 + b.style - (a.own * 2 + a.style) ||
        USABLE.indexOf(a.resource.status) - USABLE.indexOf(b.resource.status),
    );
  if (found.length === 0) return [];
  return [
    '## Tools that fit this ticket',
    '',
    'From our list, tested or checked before. Use one, or say in the pull request why none fits:',
    '',
    ...found.slice(0, 3).map(({ resource }) => `- ${resource.name}: ${describe(resource)}`),
    '',
  ];
}
