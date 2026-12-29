// Whether something still needs a folder: a running process, or a unit or script that names it.
import { readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import { join } from 'node:path';

const within = (path: string, dir: string): boolean => path === dir || path.startsWith(`${dir}/`);

const attempt = <T>(f: () => T, otherwise: T): T => {
  try {
    return f();
  } catch {
    return otherwise;
  }
};

/** The process that runs in the folder, has a file of it open, or names it on its command line. */
export function inUse(dir: string): string | undefined {
  for (const pid of readdirSync('/proc').filter((p) => /^\d+$/u.test(p) && Number(p) !== process.pid)) {
    const cwd = attempt(() => readlinkSync(`/proc/${pid}/cwd`), '');
    const open = attempt(() => readdirSync(`/proc/${pid}/fd`), []).map((f) =>
      attempt(() => readlinkSync(`/proc/${pid}/fd/${f}`), ''),
    );
    const args = attempt(() => readFileSync(`/proc/${pid}/cmdline`, 'utf8'), '').split('\0');
    if (within(cwd, dir) || open.some((p) => within(p, dir)) || args.some((a) => names(a, dir)))
      return `process ${pid} uses it`;
  }
  return undefined;
}

/** True when the text holds the path itself, not a longer name that starts the same. */
export function names(text: string, dir: string): boolean {
  for (let i = text.indexOf(dir); i >= 0; i = text.indexOf(dir, i + 1))
    if (!/[\w.-]/u.test(text[i + dir.length] ?? '')) return true;
  return false;
}

const texts = new Map<string, { path: string; text: string }[]>();

function read(root: string): { path: string; text: string }[] {
  let t = texts.get(root);
  if (t) return t;
  t = [];
  const todo = [root];
  while (todo.length) {
    const path = todo.pop() as string;
    const s = attempt(() => statSync(path), undefined);
    if (s?.isDirectory()) todo.push(...attempt(() => readdirSync(path), []).map((n) => join(path, n)));
    else if (s?.isFile() && s.size < 1 << 20) t.push({ path, text: attempt(() => readFileSync(path, 'utf8'), '') });
  }
  texts.set(root, t);
  return t;
}

/** The unit, script or setting in one of `roots` that names the folder, by full path, `~`, `$HOME` or `%h`. */
export function mentions(dir: string, roots: string[], home = process.env.HOME ?? ''): string | undefined {
  const tail = home && within(dir, home) ? dir.slice(home.length) : undefined;
  const forms = tail ? [dir, `~${tail}`, `$HOME${tail}`, `\${HOME}${tail}`, `%h${tail}`] : [dir];
  for (const root of roots)
    for (const { path, text } of read(root)) if (forms.some((f) => names(text, f))) return `named in ${path}`;
  return undefined;
}
