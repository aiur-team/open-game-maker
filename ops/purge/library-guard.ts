// Keeps every deletion away from the asset library (#4760). A path is compared by where its files really lie (drive and
// place on that drive, from the mount table), so a symlink, a second mount or a parent folder cannot hide the library.
// usage: library-guard.ts <path> <library>...   exit 0: may be deleted; exit 1: refused, the reason on stdout
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

type Mount = { at: string; drive: string; root: string };
const inside = (path: string, dir: string): boolean =>
  path === dir || path.startsWith(dir.endsWith('/') ? dir : `${dir}/`);
const unescape = (s: string): string =>
  s.replace(/\\([0-7]{3})/gu, (_, o: string) => String.fromCharCode(parseInt(o, 8)));

export function mounts(table = readFileSync('/proc/self/mountinfo', 'utf8')): Mount[] {
  return table
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [, , drive, root, at] = line.split(' ') as [string, string, string, string, string];
      return { at: unescape(at), drive, root: unescape(root) };
    });
}

/** The drive and the place on it that a real path stands for. Of two mounts at one place the later one is visible. */
export function place(path: string, table: Mount[]): { drive: string; path: string } {
  let best: Mount | undefined;
  for (const m of table) if (inside(path, m.at) && (!best || m.at.length >= best.at.length)) best = m;
  if (!best) throw new Error(`no mount holds ${path}`);
  const rest = path.slice(best.at === '/' ? 0 : best.at.length);
  return { drive: best.drive, path: `${best.root === '/' ? '' : best.root}${rest}` || '/' };
}

/** Why this path must not be deleted, or undefined. `homes` are the drives' folders the purge works on. */
export function refuse(
  path: string,
  libraries: string[],
  homes = [homedir(), tmpdir(), '/tmp'],
  table = mounts(),
): string | undefined {
  const real = realpathSync(path);
  if (real !== path) return `reached through a link: ${real}`;
  if (libraries.length === 0) return 'no library was named, so none can be ruled out';
  if (table.some((m) => m.at !== path && inside(m.at, path))) return 'a mount is under it';
  if (table.some((m) => m.at === path)) return 'it is a mount';
  const own = place(path, table);
  for (const lib of libraries) {
    if (!existsSync(lib)) continue; // a drive that is not there holds nothing this path could reach
    const l = place(realpathSync(lib), table);
    if (l.drive !== own.drive) continue;
    if (inside(own.path, l.path)) return `inside the library ${lib}`;
    if (inside(l.path, own.path)) return `holds the library ${lib}`;
  }
  const drives = homes.filter((h) => existsSync(h)).map((h) => lstatSync(realpathSync(h)).dev);
  if (!drives.includes(lstatSync(path).dev)) return 'on a drive the purge does not clean';
  return undefined;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [path, ...libraries] = process.argv.slice(2);
  let why: string | undefined = 'usage: library-guard.ts <path> <library>...';
  try {
    if (path) why = refuse(path, libraries.filter(Boolean));
  } catch (e) {
    why = (e as Error).message;
  }
  if (why) {
    process.stdout.write(`${why}\n`);
    process.exitCode = 1;
  }
}
