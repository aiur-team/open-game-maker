// Decides, per closed workspace, whether ogm-purge may delete it: every file git does not vouch for must already be in
// pushed git, the asset library or a saved copy, or be copied to the saved-files folder and verified first; commits
// only the workspace knows are saved as patches. Any failure keeps the folder.
// usage: cli.ts --mode dry|run --saved <dir> --library <dir> [--max-save-gb <n>] <workspace>...
// Prints SAVE/PATCH lines, then one "OK <workspace> ..." (may delete) or "KEEP <workspace> <reason>" per workspace.
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { parseArgs } from 'node:util';

import { Library, localCommits, pushedBlobs, SavedCopies } from './known.ts';
import { git, scan, type Candidate } from './scan.ts';
import { SaveRun } from './save.ts';

type Opts = { mode: 'dry' | 'run'; library: Library; saved: SavedCopies; run: SaveRun; maxBytes: number };
const say = (line: string): void => void process.stdout.write(`${line.replace(/[\r\n\t]+/gu, ' ')}\n`);
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The candidates found nowhere else, or the reason to keep the folder. */
function unsaved(ws: string, o: Opts): Candidate[] | string {
  const s = scan(ws);
  if ('keep' in s) return s.keep;
  let pushed: Set<string> | string | undefined;
  const out: Candidate[] = [];
  for (const c of s.candidates) {
    if (o.saved.has(c.sha256)) continue;
    pushed ??= pushedBlobs(ws);
    if (typeof pushed === 'string') return pushed;
    if (pushed.has(c.blob) || o.library.has(c)) continue;
    out.push(c);
  }
  return out;
}

/** A worktree elsewhere that hangs on this workspace: deleting the workspace would take its history and index away. */
function dependent(ws: string): string | undefined {
  return git(ws, ['worktree', 'list', '--porcelain'])
    .out.split('\n')
    .filter((l) => l.startsWith('worktree '))
    .map((l) => l.slice('worktree '.length))
    .find((p) => p !== ws && !p.startsWith(`${ws}/`) && existsSync(p));
}

function judge(ws: string, o: Opts): string {
  const other = dependent(ws);
  if (other) return `KEEP ${ws} the worktree ${other} hangs on it`;
  const files = unsaved(ws, o);
  if (typeof files === 'string') return `KEEP ${ws} ${files}`;
  const commits = localCommits(ws);
  if (typeof commits === 'string') return `KEEP ${ws} ${commits}`;
  const bytes = files.reduce((n, c) => n + c.bytes, 0);
  if (bytes > o.maxBytes)
    return `KEEP ${ws} ${(bytes / 1e9).toFixed(2)} GB to save, over the ${o.maxBytes / 1e9} GB cap`;
  const label = `${basename(dirname(ws))}-${basename(ws)}`;
  for (const c of files) say(`SAVE ${c.bytes} ${ws}/${c.rel}`);
  for (const c of commits) say(`PATCH ${ws} ${c}`);
  if (o.mode === 'run') {
    try {
      for (const c of files) {
        o.run.saveFile(ws, label, c);
        o.saved.add(c.sha256);
      }
      for (const c of commits) o.run.savePatch(ws, label, c);
    } catch (e) {
      return `KEEP ${ws} save failed: ${msg(e)}`;
    }
  }
  return `OK ${ws} files=${files.length} bytes=${bytes} patches=${commits.length}`;
}

function main(): void {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      mode: { type: 'string' },
      saved: { type: 'string' },
      library: { type: 'string', default: '' },
      'max-save-gb': { type: 'string', default: '5' },
    },
  });
  const maxBytes = Number(values['max-save-gb']) * 1e9;
  if ((values.mode !== 'dry' && values.mode !== 'run') || !values.saved || !(maxBytes >= 0)) {
    process.stderr.write('usage: cli.ts --mode dry|run --saved <dir> --library <dir> [--max-save-gb <n>] <ws>...\n');
    process.exitCode = 64;
    return;
  }
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/gu, '');
  const o: Opts = {
    mode: values.mode,
    library: new Library(values.library),
    saved: new SavedCopies(values.saved),
    run: new SaveRun(`${values.saved}/purge-${stamp}`),
    maxBytes,
  };
  for (const arg of positionals) {
    let ws: string;
    try {
      ws = realpathSync(arg);
    } catch (e) {
      say(`KEEP ${arg} ${msg(e)}`);
      continue;
    }
    try {
      say(judge(ws, o));
    } catch (e) {
      say(`KEEP ${ws} check failed: ${msg(e)}`);
    }
  }
}

main();
