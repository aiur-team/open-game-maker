import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { areaText, type Area, type SkillsConfig } from './roles.js';
import { currentLabels, type LabelAliases } from './skill-aliases.js';
import { UNSURE } from './ticket-labels.js';

/** An answer to say to whoever asked, not a fault. */
export class PreloadError extends Error {}

export type Preload = {
  labels: string[];
  /** The ticket the labels are from. It also carries labels that say nothing about skills. */
  ticket?: number;
  config: SkillsConfig;
  /** Where labels that went lead. */
  old?: LabelAliases;
  areas: Area[];
  /** Where a skill's SKILL.md is, and how to name that file to the reader. */
  find(skill: string): { file: string; shown: string } | undefined;
  /** Lines that name the tools for this ticket. */
  tools?: string[];
  maxBytes?: number;
};

const FIND_MORE = [
  '## Finding more',
  '',
  '`gm skills search <words>` finds roles and skills, `gm skills show <name>` prints one, `gm skills role <name>` lists a',
  "role's skills. Where `gm` is not built, the table is `gm-core/references/roles.md` and each skill is its folder's",
  '`SKILL.md`. Take, add or drop roles as the problem asks, and say so in the pull request:',
  '`Roles: used <roles>; added <roles>; dropped <roles>`.',
];

function checked({ labels: given, old = {}, ticket, config, areas }: Preload): { known: string[]; shown: Area[] } {
  const labels = currentLabels(given, old);
  const isKnown = (label: string) => Object.hasOwn(config.by_label, label);
  const unknown = labels.filter((label) => !isKnown(label) && (ticket === undefined || /^(?:area|role):/.test(label)));
  const who = ticket === undefined ? 'these labels' : `#${ticket}`;
  if (unknown.length > 0) throw new PreloadError(`${who}: ${unknown.join(', ')} is not in gm-core/references/roles.md`);
  const known = labels.filter(isKnown);
  const shown = known.includes(UNSURE)
    ? areas
    : areas.filter(({ label, roles }) => [label, ...roles.map((role) => role.label)].some((it) => known.includes(it)));
  if (shown.length === 0)
    throw new PreloadError(`${who} has no area: add an area:<name> label from gm-core/references/roles.md`);
  return { known, shown };
}

/**
 * What an agent starts with (#4682): the skills of its ticket's labels, the same ones aiur inlines, then the other
 * roles of the area. Skills are whole or, past `maxBytes`, named with their file.
 */
export function preloadText(preload: Preload): string {
  const { known, shown } = checked(preload);
  const names = [...new Set(['gm-core', ...known.flatMap((label) => preload.config.by_label[label]!)])];
  const skills = names.map((name) => {
    const found = preload.find(name);
    if (!found) throw new PreloadError(`${name} is not installed here: gm skills sync`);
    const text = readFileSync(found.file, 'utf8').trim();
    return { name, shown: found.shown, text, digest: createHash('sha256').update(text).digest('hex').slice(0, 12) };
  });
  const what = preload.ticket === undefined ? known.join(' ') : `#${preload.ticket} (${known.join(' ')})`;
  const others = shown.flatMap((area) => {
    const free = (roles: Area['roles']) => roles.filter(({ label }) => !known.includes(label));
    return [...areaText({ ...area, roles: free(area.roles), often: free(area.often) }, shown.length === 1), ''];
  });
  const render = (whole: Set<string>): string => {
    const left = skills.filter(({ name }) => !whole.has(name));
    const list = skills.filter(({ name }) => whole.has(name)).map(({ name, digest }) => `${name}@${digest}`);
    return [
      `Skills preloaded for ${what}: ${list.join(' ') || 'none'}`,
      '',
      ...(left.length > 0
        ? [
            'Read this first, whole and in this order, before anything else; it did not fit here:',
            '',
            ...left.map((skill, at) => `${at + 1}. ${skill.name}: ${skill.shown}`),
            '',
          ]
        : []),
      ...skills
        .filter(({ name }) => whole.has(name))
        .flatMap((skill) => [`<skill name="${skill.name}" file="${skill.shown}">`, skill.text, '</skill>', '']),
      ...(preload.tools ?? []),
      ...others,
      ...FIND_MORE,
    ].join('\n');
  };
  const max = preload.maxBytes ?? preload.config.preload_max_bytes;
  const whole = new Set<string>();
  for (const { name } of skills) {
    whole.add(name);
    if (Buffer.byteLength(render(whole)) > max) whole.delete(name);
  }
  const text = render(whole);
  if (Buffer.byteLength(text) > max)
    throw new PreloadError(`--max-bytes ${max} is too small: the list alone takes ${Buffer.byteLength(text)}`);
  return text;
}
