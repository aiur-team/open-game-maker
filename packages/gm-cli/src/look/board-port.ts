import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

export type BoardSource = {
  board: string;
  /** Line ranges (1-based, inclusive) of the board's own CSS and screen markup. */
  style?: { from: number; to: number };
  markup?: { from: number; to: number };
  /** Local stylesheets the board links, relative to the repository root. */
  stylesheets: string[];
  /** Other boards it embeds with `<dc-import name=...>`, when their file exists beside it. */
  imports: string[];
  /** Classes on the screen markup, minus the board's own preview controls (`board*`). */
  classes: string[];
};

const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length;

/** Locate the parts of a Claude Design `.dc.html` board that a port copies: its CSS, markup, stylesheets and classes. */
export function boardSource(root: string, board: string): BoardSource {
  const path = join(root, board);
  if (!existsSync(path)) throw new Error(`no board at ${board}`);
  const text = readFileSync(path, 'utf8');
  const dir = dirname(path);
  const range = (open: RegExp, close: string) => {
    const start = text.search(open);
    if (start < 0) return undefined;
    const end = text.indexOf(close, start);
    return end < 0 ? undefined : { from: lineOf(text, start), to: lineOf(text, end), body: text.slice(start, end) };
  };
  const style = range(/<style>/, '</style>');
  const markup = range(/<\/helmet>/, '</x-dc>');
  const stylesheets = [...text.matchAll(/<link[^>]+href="([^"]+\.css)"/g)]
    .map((m) => m[1]!)
    .filter((href) => !/^https?:/.test(href) && existsSync(join(dir, href)))
    .map((href) => relative(root, join(dir, href)));
  const imports = [...(markup?.body ?? '').matchAll(/<dc-import\s+name="([^"]+)"/g)]
    .map((m) => `${m[1]}.dc.html`)
    .filter((file) => existsSync(join(dir, file)))
    .map((file) => relative(root, join(dir, file)));
  const classes = new Set<string>();
  for (const m of (markup?.body ?? '').matchAll(/\bclass="([^"]+)"/g))
    for (const name of m[1]!.split(/\s+/))
      if (name && !name.includes('{{') && !/^board(-|$)/.test(name)) classes.add(name);
  return {
    board,
    ...(style ? { style: { from: style.from, to: style.to } } : {}),
    ...(markup ? { markup: { from: markup.from, to: markup.to } } : {}),
    stylesheets: [...new Set(stylesheets)],
    imports: [...new Set(imports)],
    classes: [...classes].sort(),
  };
}

/** Board classes that appear nowhere in the ported files: a port that re-draws instead of copying misses them. */
export function missingClasses(source: BoardSource, files: { path: string; text: string }[]): string[] {
  const all = files.map((file) => file.text).join('\n');
  return source.classes.filter(
    (name) => !new RegExp(`(^|[^\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w-])`).test(all),
  );
}
