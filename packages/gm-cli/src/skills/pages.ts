import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

import type { SkillEntry } from './catalog.js';

export type PageHit = { name: string; page: string; description: string };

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

/** Pages of the skills whose title or headings name any of the words, most hits first; the title counts twice. */
export function searchPages(entries: SkillEntry[], words: string[]): PageHit[] {
  const terms = words.map((word) => word.toLowerCase()).filter((word) => word !== '');
  const has = (text: string) => terms.filter((term) => text.toLowerCase().includes(term));
  const scored = entries.flatMap(({ name, file }) =>
    pageFiles(dirname(file)).map((path) => {
      const [title = '', ...rest] = headings(readFileSync(path, 'utf8'));
      const matched = rest.filter((heading) => has(heading).length > 0);
      const score = 2 * has(title).length + has(matched.join('\n')).length;
      const page = relative(dirname(file), path).split(sep).join('/');
      return { hit: { name, page, description: [title, matched.join('; ')].filter(Boolean).join(': ') }, score };
    }),
  );
  return scored
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.hit.name.localeCompare(b.hit.name) || a.hit.page.localeCompare(b.hit.page))
    .map(({ hit }) => hit);
}
