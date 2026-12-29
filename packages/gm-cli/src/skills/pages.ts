import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

import type { SkillEntry } from './catalog.js';
import { hasAny, matching, type Hit, type Scored } from './match.js';

/** `name` is the skill, `page` the file in its folder. */
export type PageHit = Hit & { page: string };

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

/** Pages of the skills whose title or headings name any of the words; the title counts twice. */
export function searchPages(entries: SkillEntry[], words: string[]): (PageHit & Scored)[] {
  const pages = entries.flatMap(({ name, file }) =>
    pageFiles(dirname(file)).map((path) => {
      const [title = '', ...rest] = headings(readFileSync(path, 'utf8'));
      return { name, page: relative(dirname(file), path).split(sep).join('/'), title, rest };
    }),
  );
  return matching(pages, words, ({ name, page, title, rest }) => {
    const named = rest.filter((heading) => hasAny(heading, words)).join('; ');
    return {
      hit: { kind: 'page' as const, name, page, description: [title, named].filter(Boolean).join(': ') },
      fields: [
        [title, 2],
        [rest.join('\n'), 1],
      ],
    };
  });
}
