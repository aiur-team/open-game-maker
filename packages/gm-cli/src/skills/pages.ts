import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

import type { SkillEntry } from './catalog.js';
import { matching, type Hit } from './match.js';

function pageFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isFile()) return entry.name.endsWith('.md') && entry.name !== 'SKILL.md' ? [path] : [];
    /* A folder with its own SKILL.md is another skill, and its pages belong to that one. */
    if (!entry.isDirectory() || entry.name === 'node_modules') return [];
    return readdirSync(path).includes('SKILL.md') ? [] : pageFiles(path);
  });
}

function headings(text: string): string[] {
  const prose = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, '');
  return [...prose.matchAll(/^#{1,6}\s+(.+)$/gm)].map((match) => match[1]!.trim());
}

/** Pages of the skills by their title and headings; the title counts more. */
export function searchPages(entries: SkillEntry[], words: string[]) {
  const pages = entries.flatMap(({ name: skill, file }) =>
    pageFiles(dirname(file)).map((path) => {
      const [title = '', ...rest] = headings(readFileSync(path, 'utf8'));
      return { skill, page: relative(dirname(file), path).split(sep).join('/'), title, rest };
    }),
  );
  return matching(pages, words, ({ skill, page, title, rest }) => ({
    hit: { kind: 'page', name: `${skill}/${page}`, description: title, skill, page } satisfies Hit &
      Record<string, unknown>,
    fields: [
      [title, 2],
      [rest.join(' '), 1],
    ],
  }));
}
