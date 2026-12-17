import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import type { LockEntry } from '@ogm/contracts';

/**
 * What a game's shipped code refers to: asset ids written as string literals in `src/` and `index.html`. The asset
 * list (`assets.lock.json`) is the record of what ships, so a literal id missing from it is a build error, and a list
 * entry nothing refers to is unused.
 */
export type References = {
  /** Literal asset id → the first file that names it. */
  ids: Map<string, string>;
  /** Literal asset id → every place that names it. */
  sites: Map<string, Site[]>;
  /** Ids the code builds at runtime (`t3:${game}/voice/${line}`): they can match entries but never fail a build. */
  patterns: Array<{ pattern: RegExp } & Site>;
  /** Scanned source text, for entries referred to by their repo path instead of their id. */
  sources: Array<{ file: string; text: string; lines: number[] }>;
};

/** A file relative to the scanned game folder and the 1-based line in it. */
export type Site = { file: string; line: number };

const SOURCE = /\.(?:[cm]?[jt]sx?|json|html|css|vue|svelte)$/;
const TEST = /\.(?:test|spec)\.[^.]+$/;
const LITERAL = /(['"`])(t[123]:[A-Za-z0-9][A-Za-z0-9_-]*\/[A-Za-z0-9/._-]+?(?:@[A-Za-z0-9._-]+)?)\1/g;
const TEMPLATE = /`(t[123]:[^`]*?\$\{[^`]*)`/g;

export function isScannedSource(path: string): boolean {
  if (path === 'index.html') return true;
  if (!path.startsWith('src/')) return false;
  const parts = path.split('/');
  const name = parts.at(-1)!;
  return (
    SOURCE.test(name) && !TEST.test(name) && !parts.some((part) => part === 'node_modules' || part === '__tests__')
  );
}

async function sourceFiles(cwd: string): Promise<string[]> {
  const files = existsSync(join(cwd, 'index.html')) ? ['index.html'] : [];
  const root = join(cwd, 'src');
  if (!existsSync(root)) return files;
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const path = relative(cwd, join(entry.parentPath, entry.name)).replaceAll(sep, '/');
    if (!entry.isFile() || !isScannedSource(path)) continue;
    files.push(path);
  }
  return files.sort();
}

/**
 * The text with comments removed, so an id named only in a comment is neither a reference nor a build error. Strings
 * are kept whole; a template literal's `${}` is read as part of the string. A removed comment keeps its line breaks, so
 * line numbers still match the file.
 */
function withoutComments(text: string, file: string): string {
  if (file.endsWith('.json')) return text;
  const html = file.endsWith('.html') || file.endsWith('.vue') || file.endsWith('.svelte');
  let out = '';
  let quote: string | null = null;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;
    if (quote !== null) {
      out += char;
      if (char === '\\') out += text[++at] ?? '';
      else if (char === quote || (char === '\n' && quote !== '`')) quote = null;
      continue;
    }
    const close = html && text.startsWith('<!--', at) ? '-->' : text.startsWith('/*', at) ? '*/' : null;
    if (close !== null) {
      const end = text.indexOf(close, at + 2);
      const next = end === -1 ? text.length : end + close.length;
      out += text.slice(at, next).replace(/[^\n]/g, '');
      at = next - 1;
      continue;
    }
    if (text.startsWith('//', at) && !html && text[at - 1] !== ':') {
      const end = text.indexOf('\n', at);
      at = end === -1 ? text.length : end - 1;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') quote = char;
    out += char;
  }
  return out;
}

function templatePattern(template: string): RegExp {
  const parts = template.split(/\$\{[^}]*\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('.+')}$`);
}

/** Offsets where each line starts. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  return starts;
}

function lineAt(starts: number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle]! <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

export async function scanReferences(cwd: string): Promise<References> {
  const references: References = { ids: new Map(), sites: new Map(), patterns: [], sources: [] };
  for (const file of await sourceFiles(cwd)) {
    const text = withoutComments(await readFile(join(cwd, file), 'utf8'), file);
    const lines = lineStarts(text);
    references.sources.push({ file, text, lines });
    for (const match of text.matchAll(LITERAL)) {
      const id = match[2]!;
      if (!references.ids.has(id)) references.ids.set(id, file);
      const sites = references.sites.get(id) ?? [];
      sites.push({ file, line: lineAt(lines, match.index) });
      references.sites.set(id, sites);
    }
    for (const match of text.matchAll(TEMPLATE)) {
      references.patterns.push({ pattern: templatePattern(match[1]!), file, line: lineAt(lines, match.index) });
    }
  }
  return references;
}

/**
 * Every place the code names an entry: its id in a literal, a runtime template that can build its id, or its repo
 * path. `gm assets unused` lists the entries with none, so the two can never disagree.
 */
export function usedAt(entry: Pick<LockEntry, 'id' | 'path'>, references: References): Site[] {
  const found = new Map<string, Site>();
  const add = (site: Site) => found.set(`${site.file}:${site.line}`, site);
  for (const site of references.sites.get(entry.id) ?? []) add(site);
  for (const { pattern, file, line } of references.patterns) if (pattern.test(entry.id)) add({ file, line });
  if (entry.path) {
    for (const { file, text, lines } of references.sources) {
      for (let at = text.indexOf(entry.path); at !== -1; at = text.indexOf(entry.path, at + entry.path.length))
        add({ file, line: lineAt(lines, at) });
    }
  }
  return [...found.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

export function isReferenced(entry: Pick<LockEntry, 'id' | 'path'>, references: References): boolean {
  return usedAt(entry, references).length > 0;
}

/** Literal ids the code names that the list does not hold, each with the file that names it. */
export function unlisted(listed: Iterable<string>, references: References): Array<{ id: string; file: string }> {
  const held = new Set(listed);
  return [...references.ids].filter(([id]) => !held.has(id)).map(([id, file]) => ({ id, file }));
}
