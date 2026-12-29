import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { SkillEntry } from './catalog.js';
import { matching, type Hit } from './match.js';

export type Mechanic = {
  id: string;
  name: string;
  /** Its place in `families`, from 1. */
  family: number;
  game: string;
  source: string;
  roles: string[];
  tags: string[];
  line: string;
};
export type Mechanics = { about: string; families: string[]; mechanics: Mechanic[] };
/** A design idea and where a skill explains it: `heading` of `page`, or of its SKILL.md. */
export type Concept = { name: string; words: string[]; skill: string; page?: string; heading: string };

const CARD = 'https://davidnorman.dev/game-mixer/?card=';

export function readMechanics(pack: string): Mechanics {
  return JSON.parse(readFileSync(join(pack, 'gm-core/references/mechanics.json'), 'utf8')) as Mechanics;
}

export function readConcepts(pack: string): Concept[] {
  const file = join(pack, 'gm-core/references/concepts.json');
  return (JSON.parse(readFileSync(file, 'utf8')) as { concepts: Concept[] }).concepts;
}

export function searchConcepts(concepts: Concept[], skills: SkillEntry[], words: string[]) {
  return matching(concepts, words, ({ name, words: said, skill, page, heading }) => {
    const entry = skills.find((candidate) => candidate.name === skill);
    const file = entry ? join(dirname(entry.file), page ?? 'SKILL.md') : null;
    const description = file ? `${file} § ${heading}` : `${skill} is not installed here: gm skills sync`;
    return {
      hit: { kind: 'concept', name, description, skill, file, heading } satisfies Hit & Record<string, unknown>,
      fields: [
        [name, 3],
        [said.join(' '), 2],
      ],
    };
  });
}

/** Mechanics by name, line, tags and example game, and by the words people use for the concepts they are tagged with. */
export function searchMechanics({ families, mechanics }: Mechanics, concepts: Concept[], words: string[]) {
  const said = new Map(concepts.map(({ name, words: list }) => [name, list.join(' ')]));
  return matching(mechanics, words, (mechanic) => {
    const { id, name, family, game, roles, tags, line } = mechanic;
    const card = `${CARD}${id}`;
    const description = `${line} (${game}; ${roles.join(', ')}) ${card}`;
    return {
      hit: {
        ...mechanic,
        kind: 'mechanic',
        family: families[family - 1]!,
        card,
        description,
      } satisfies Hit & Record<string, unknown>,
      fields: [
        [name, 3],
        [line, 2],
        [tags.join(' '), 2],
        [[families[family - 1], game, ...roles].join(' '), 1],
      ],
      aside: tags.map((tag) => said.get(tag) ?? '').join(' '),
    };
  });
}
