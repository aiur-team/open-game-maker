import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';

export type BuildDifference = { path: string; reason: string };

/* Vite puts a hash of a chunk's content in its name, and so in every file that loads it. A lower-case word is not a hash. */
const HASHED = /-(?=[a-z_-]*[A-Z0-9])[A-Za-z0-9_-]{8}(?=\.[a-z0-9]+(?:\.map)?$)/u;
const STAMP = /\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z\b/gu;

function buildFiles(root: string): Map<string, Buffer> {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return new Map(
    files.map((entry) => {
      const file = join(entry.parentPath, entry.name);
      return [relative(root, file).split(sep).join(posix.sep), readFileSync(file)];
    }),
  );
}

/** Bytes that are not UTF-8 would all decode to the same character. */
const isBinary = (content: Buffer) => content.includes(0) || !Buffer.from(content.toString('utf8')).equals(content);

function firstDifference(before: string, after: string): string {
  let at = 0;
  while (before[at] === after[at]) at += 1;
  const excerpt = (text: string) => JSON.stringify(text.slice(Math.max(0, at - 30), at + 50));
  return `${excerpt(before)} became ${excerpt(after)}`;
}

/** Files by name without the content hash. Two chunks can then share a name; those keep their full names. */
function stableNames(files: Map<string, Buffer>): Map<string, string> {
  const names = new Map<string, string>();
  for (const path of files.keys()) {
    const name = path.replace(HASHED, '');
    names.set(names.has(name) ? path : name, path);
  }
  return names;
}

export type BuildComparison = {
  files: number;
  /** Files that differ only in a time the build wrote or in the names of renamed chunks. */
  stampsOnly: string[];
  differences: BuildDifference[];
};

/** The files that differ between two builds, each with its reason. */
export function compareBuilds(before: string, after: string): BuildComparison {
  const old = buildFiles(before);
  const now = buildFiles(after);
  const oldNames = stableNames(old);
  const newNames = stableNames(now);
  const renamed = [...newNames].flatMap(([name, path]) => {
    const previous = oldNames.get(name);
    return previous && previous !== path ? [[posix.basename(path), posix.basename(previous)] as const] : [];
  });
  const plain = (text: Buffer) =>
    renamed
      .reduce((content, [name, previous]) => content.replaceAll(name, previous), text.toString('utf8'))
      .replace(STAMP, '<time>');
  const stampsOnly: string[] = [];
  const differences: BuildDifference[] = [];
  for (const [name, path] of oldNames) {
    const counterpart = newNames.get(name);
    if (!counterpart) {
      differences.push({ path, reason: 'only in the old build' });
      continue;
    }
    const [a, b] = [old.get(path)!, now.get(counterpart)!];
    if (a.equals(b)) continue;
    if (isBinary(a) || isBinary(b)) {
      differences.push({ path, reason: `binary content differs (${a.length} and ${b.length} bytes)` });
      continue;
    }
    const [x, y] = [plain(a), plain(b)];
    if (x === y) stampsOnly.push(path);
    else differences.push({ path, reason: `text differs: ${firstDifference(x, y)}` });
  }
  for (const [name, path] of newNames)
    if (!oldNames.has(name)) differences.push({ path, reason: 'only in the new build' });
  return { files: now.size, stampsOnly, differences };
}
