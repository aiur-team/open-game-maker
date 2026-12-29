import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

/** When a process started, so that a later process with the same number is not taken for it; '' when it is gone. */
function startOf(pid: number): string {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? '';
  } catch {
    return '';
  }
}

/**
 * The files one publish makes in the publish folder. Whoever started a publish can end it before it deletes them, so
 * they are written down beside its scratch folder, and the next publish of the game deletes those of an ended one.
 */
export function publishWork(root: string, slug: string) {
  mkdirSync(root, { recursive: true });
  for (const name of readdirSync(root)) {
    if (!name.startsWith(`${slug}.`) || !name.endsWith('.run')) continue;
    const record = join(root, name);
    let run: { pid: number; started: string; files: string[] };
    try {
      run = JSON.parse(readFileSync(record, 'utf8'));
    } catch {
      continue;
    }
    if (startOf(run.pid) === run.started) continue;
    for (const file of run.files) if (dirname(file) === root) rmSync(file, { recursive: true, force: true });
    rmSync(record, { force: true });
  }
  const scratch = mkdtempSync(join(root, `${slug}.`));
  const record = join(root, `${basename(scratch)}.run`);
  const files: string[] = [];
  let ended = false;
  const add = (file: string) => {
    files.push(file);
    writeFileSync(record, JSON.stringify({ pid: process.pid, started: startOf(process.pid), files }));
    return file;
  };
  add(scratch);
  return {
    scratch,
    add,
    /** Deletes the files, except those a person asked to keep. False when that was done before. */
    end(keep: string[] = []): boolean {
      if (ended) return false;
      ended = true;
      for (const file of files) if (!keep.includes(file)) rmSync(file, { recursive: true, force: true });
      rmSync(record, { force: true });
      return true;
    },
  };
}
