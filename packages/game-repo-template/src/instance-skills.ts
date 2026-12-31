import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { isAlias, isMap, parse, parseDocument } from 'yaml';

/** One name in two layers, or a skill folder that cannot be loaded. The message says what to rename. */
export class SkillLayerError extends Error {
  override name = 'SkillLayerError';
}

const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
/** What the archive for in-app agents can hold. */
const MAX_PATH_BYTES = 100;

/** The one name a skill folder of the instance or a game has. Readers must not disagree about it, so it is read strictly. */
export function strictSkillName(folder: string, shown: string): string {
  if (!stat(join(folder, 'SKILL.md'))?.isFile()) throw new SkillLayerError(`${shown} has no SKILL.md`);
  assertFilesOnly(folder, shown);
  const text = readFileSync(join(folder, 'SKILL.md'), 'utf8');
  let name: unknown;
  try {
    name = (parse(/^---\r?\n([\s\S]*?)\r?\n---/u.exec(text)?.[1] ?? '') as { name?: unknown } | null)?.name;
  } catch (error) {
    throw new SkillLayerError(`${shown}/SKILL.md starts with invalid YAML: ${(error as Error).message.split('\n')[0]}`);
  }
  if (typeof name !== 'string' || !NAME.test(name))
    throw new SkillLayerError(`${shown}/SKILL.md needs a name of small letters, numbers and hyphens at its start`);
  return name;
}

/** Every name a reader could take from a skill, whichever way it reads the start of the file. */
export function possibleSkillNames(text: string): string[] {
  const head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/u.exec(text)?.[1] ?? '';
  const names = [...head.matchAll(/^[ \t]*['"]?name['"]?[ \t]*:[ \t]*['"]?([\w-]+)/gimu)].map((match) => match[1]!);
  const document = parseDocument(head, { uniqueKeys: false });
  const { contents } = document;
  const read = isMap(contents) ? contents.items.filter(({ key }) => String(key).toLowerCase() === 'name') : [];
  return [...names, ...read.map(({ value }) => String(isAlias(value) ? value.resolve(document) : value).trim())].map(
    (name) => name.toLowerCase(),
  );
}

function assertFilesOnly(folder: string, shown: string, inside = ''): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = `${inside}${entry.name}`;
    if (entry.isDirectory()) assertFilesOnly(join(folder, entry.name), shown, `${path}/`);
    else if (!entry.isFile()) throw new SkillLayerError(`${shown}/${path} is not a file; a skill holds its files`);
    else if (inside && entry.name === 'SKILL.md')
      throw new SkillLayerError(`${shown}/${path} is a skill inside a skill; give it a folder of its own`);
    else if (Buffer.byteLength(`${shown.split('/').at(-1)}/${path}`) > MAX_PATH_BYTES)
      throw new SkillLayerError(`the path ${shown}/${path} is too long`);
  }
}

/**
 * The skill folders of an instance's shared repository, sorted. They share the `gm-` names with core's, so each needs
 * a name of its own: the later layer adds to the earlier one and never replaces a skill of it.
 */
export function instanceSkillNames(directory: string, core: ReadonlySet<string>): string[] {
  const found = stat(directory);
  if (!found) return [];
  if (!found.isDirectory()) throw new SkillLayerError(`${directory} is not a folder`);
  const entries = readdirSync(directory, { withFileTypes: true }).filter((entry) => !entry.isFile());
  return entries
    .map(({ name }) => {
      const shown = `skills/${name}`;
      if (!stat(join(directory, name))!.isDirectory()) throw new SkillLayerError(`${shown} is a link; hold the folder`);
      if (!/^gm-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name))
        throw new SkillLayerError(`${shown} in the instance's repository needs a name that starts with gm-`);
      if (core.has(name))
        throw new SkillLayerError(
          `two skills are named ${name}: core's and ${shown} of the instance's repository. Rename the instance's; it cannot replace core's`,
        );
      const own = strictSkillName(join(directory, name), shown);
      if (own !== name) throw new SkillLayerError(`${shown}/SKILL.md calls itself ${own}; use ${name}`);
      return name;
    })
    .sort();
}
