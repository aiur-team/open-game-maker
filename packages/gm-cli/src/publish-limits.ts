/*
 * Runs one step of a build of code from outside (#4698) and ends it when its folder grows too large or the disk gets
 * full: `node publish-limits.js <verdict file> <folder> <max bytes> <min free bytes> <command> [args]`. `gm publish`
 * waits for each step without doing anything else, so this has to be a process of its own. It imports only Node.
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { lstat, readdir, statfs } from 'node:fs/promises';
import { join } from 'node:path';

const [verdict, folder, max, free, command, ...args] = process.argv.slice(2) as [
  ...[string, string, string, string, string],
  ...string[],
];
const [maxBytes, minFreeBytes] = [Number(max), Number(free)];
const gib = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GiB`;

/** The bytes below a folder, counted no further than the limit. One that hides its content counts as too large. */
async function size(root: string): Promise<number> {
  let bytes = 0;
  const open = [root];
  for (let next = open.pop(); next !== undefined && bytes <= maxBytes; next = open.pop()) {
    const at = next;
    const names = await readdir(at, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'EACCES') bytes = Infinity;
      return [];
    });
    for (const name of names) {
      const path = join(at, name.name);
      if (name.isDirectory()) open.push(path);
      else bytes += ((await lstat(path).catch(() => undefined))?.blocks ?? 0) * 512;
    }
  }
  return bytes;
}

async function problem(whole: boolean): Promise<string | undefined> {
  const disk = await statfs(folder);
  if (disk.bavail * disk.bsize < minFreeBytes)
    return `less than ${gib(minFreeBytes)} of the studio's disk is free; try again later`;
  return whole && (await size(folder)) > maxBytes ? `the build takes more than ${gib(maxBytes)} of disk` : undefined;
}

let child: ReturnType<typeof spawn> | undefined;
const end = () => {
  try {
    if (child?.pid) process.kill(-child.pid, 'SIGKILL');
  } catch {
    /* It is gone already. */
  }
};
const refuse = (why: string) => {
  writeFileSync(verdict, why);
  end();
  process.exitCode = 1;
};
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const)
  process.on(signal, () => {
    end();
    process.exit(1);
  });

const early = await problem(false);
if (early) refuse(early);
else {
  child = spawn(command, args, { stdio: 'inherit', detached: true });
  let over = false;
  const done = new Promise<number>((resolve) => {
    child!.once('error', (error) => {
      process.stderr.write(`${error.message}\n`);
      resolve(1);
    });
    child!.once('close', (code) => resolve(code ?? 1));
  }).finally(() => (over = true));
  void (async () => {
    for (let turn = 0; !over; turn += 1) {
      const why = await problem(turn % 3 === 0);
      if (why && !over) return refuse(why);
      await new Promise((resolve) => setTimeout(resolve, 1_000).unref());
    }
  })();
  const code = await done;
  const late = await problem(true);
  if (late) refuse(late);
  else process.exitCode = code;
}
