import { lstat, open, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { WorkLogEntry, WorkRef } from '@ogm/contracts';

import { commandStep, fileName, messageWords, plainWords, stepText, toolStep, type Step } from './run-log-words.js';

/**
 * The worker run logs the host's launcher keeps, one folder per ticket (`<kind>-<issue>/`): `run-<stamp>.jsonl` per run
 * (Codex `exec --json` events or Claude `stream-json`), `runs.tsv` with each finished run's times and exit, and
 * `prepare.log` naming the ticket's workspace (`…/<owner>/<repo>/<issue>`). Only the agent's own messages and its tool
 * calls are read; prompts, tool output and reasoning are skipped, and every line passes the plain-words filter.
 */

type Item = { at?: string; kind: 'message' | 'step'; text?: string; step?: Step; id: string };
type Run = { stamp: string; file: string; start: string; end?: string; exit?: number };
// A run file read so far: `offset` bytes up to the last complete line (`lines` of them), and the time first given to
// each line that carries none, so a line keeps its place (and a page cursor its meaning) as the run grows.
type Parsed = {
  workspace?: string;
  size: number;
  mtimeMs: number;
  offset: number;
  lines: number;
  items: Item[];
  root?: string;
  times: Map<string, string>;
};

const RUN_FILE = /^run-(\d{8}T\d{6}Z)\.jsonl$/;
const MAX_RUN_BYTES = 64 * 1024 * 1024;
// Parsed runs, newest use last; the oldest is dropped past this many files.
const MAX_CACHED_RUNS = 256;
const cache = new Map<string, Parsed>();

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const stampTime = (stamp: string) =>
  `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`;

const iso = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const time = Date.parse(value);
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
};

async function readText(path: string): Promise<string | undefined> {
  const info = await lstat(path).catch(() => undefined);
  if (!info?.isFile() || info.size > MAX_RUN_BYTES) return undefined;
  return readFile(path, 'utf8').catch(() => undefined);
}

// The ticket's workspace, when `prepare.log` names this repository's ticket; a folder for another repo is not ours.
function workspaceOf(prepare: string, ref: WorkRef): string | undefined {
  const tail = `/${ref.repo}/${ref.issue}`.toLowerCase();
  for (const token of prepare.split(/\s+/)) {
    const path = token.replace(/^[a-z_]+=/u, '').replace(/\/+$/u, '');
    if (path.toLowerCase().endsWith(tail)) return path;
  }
  return undefined;
}

function codexItem(event: Record<string, unknown>, id: string, root?: string): Item[] {
  if (event.type !== 'item.completed') return [];
  const item = record(event.item);
  switch (item.type) {
    case 'agent_message':
      return typeof item.text === 'string' ? [{ kind: 'message', text: messageWords(item.text, root), id }] : [];
    case 'command_execution':
      return [{ kind: 'step', step: commandStep(typeof item.command === 'string' ? item.command : ''), id }];
    case 'file_change':
      return (Array.isArray(item.changes) ? item.changes : []).map((change, index) => ({
        kind: 'step' as const,
        step: { verb: 'Changed', file: fileName(record(change).path, root) },
        id: `${id}.${index}`,
      }));
    case 'web_search':
      return [{ kind: 'step', step: { verb: 'Searched the web' }, id }];
    case 'collab_tool_call':
      return item.tool === 'spawn_agent' ? [{ kind: 'step', step: { verb: 'Asked a helper agent' }, id }] : [];
    default:
      return [];
  }
}

function claudeItem(event: Record<string, unknown>, id: string, root?: string): Item[] {
  const at = iso(event.timestamp ?? event.written_at);
  if (event.type === 'system' && event.subtype === 'code_change_published' && event.action === 'created') {
    const number = /^\d+$/.test(String(event.identifier)) ? ` #${String(event.identifier)}` : '';
    return [{ at, kind: 'step', step: { verb: `Opened pull request${number}` }, id }];
  }
  // Only the agent's own turns: the prompt and every tool result arrive as `user` events and are never read.
  if (event.type !== 'assistant' || event.parent_tool_use_id) return [];
  const content = record(event.message).content;
  return (Array.isArray(content) ? content : []).flatMap((value, index): Item[] => {
    const block = record(value);
    if (block.type === 'text' && typeof block.text === 'string')
      return [{ at, kind: 'message', text: messageWords(block.text, root), id: `${id}.${index}` }];
    if (block.type !== 'tool_use' || typeof block.name !== 'string') return [];
    const step = toolStep(block.name, record(block.input), root);
    return step ? [{ at, kind: 'step', step, id: `${id}.${index}` }] : [];
  });
}

/** Items of a run's lines, numbered from `first`; `at` is set where the log carries a time. */
export function parseLines(
  lines: string[],
  first: number,
  prefix: string,
  workspace?: string,
): { items: Item[]; root?: string } {
  let root = workspace;
  const items: Item[] = [];
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    let event: Record<string, unknown>;
    try {
      event = record(JSON.parse(line));
    } catch {
      return;
    }
    if (!root && event.type === 'system' && event.subtype === 'init' && typeof event.cwd === 'string') root = event.cwd;
    // Padded, so lines sharing a time still sort in log order by id.
    const id = `${prefix}:${String(first + index).padStart(7, '0')}`;
    items.push(...(typeof event.type === 'string' && 'item' in event ? codexItem : claudeItem)(event, id, root));
  });
  return { items: items.filter((item) => item.kind === 'step' || item.text), root };
}

const whole = (line: string) => {
  try {
    JSON.parse(line);
    return true;
  } catch {
    return false;
  }
};

// Reads `path` from `from` to its current end; only whole lines are consumed, a line still being written waits.
async function readAppended(path: string, from: number, size: number): Promise<{ lines: string[]; bytes: number }> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(size - from);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, from);
    const text = buffer.subarray(0, bytesRead).toString('utf8');
    const end = text.lastIndexOf('\n');
    // A last line with no newline is taken once it parses whole: a finished log need not end in one.
    const tail = text.slice(end + 1);
    if (tail.trim() && whole(tail)) return { lines: text.split('\n'), bytes: bytesRead };
    if (end === -1) return { lines: [], bytes: 0 };
    return { lines: text.slice(0, end).split('\n'), bytes: Buffer.byteLength(text.slice(0, end + 1)) };
  } finally {
    await handle.close();
  }
}

// The run's parsed items, reading only what was appended since the last read; a shrunk or replaced file starts over.
async function parsedRun(path: string, stamp: string, workspace?: string): Promise<Parsed | undefined> {
  const info = await lstat(path).catch(() => undefined);
  if (!info?.isFile()) return undefined;
  let parsed = cache.get(path);
  if (parsed && (parsed.workspace !== workspace || info.size < parsed.size || info.mtimeMs < parsed.mtimeMs))
    parsed = undefined;
  parsed ??= { workspace, size: 0, mtimeMs: 0, offset: 0, lines: 0, items: [], times: new Map() };
  if (info.size > parsed.offset && info.size <= MAX_RUN_BYTES) {
    const read = await readAppended(path, parsed.offset, info.size).catch(() => ({ lines: [], bytes: 0 }));
    const more = parseLines(read.lines, parsed.lines, `run:${stamp}`, parsed.root ?? workspace);
    parsed.items.push(...more.items);
    parsed.root ??= more.root;
    parsed.offset += read.bytes;
    parsed.lines += read.lines.length;
  }
  parsed.size = info.size;
  parsed.mtimeMs = info.mtimeMs;
  cache.delete(path);
  cache.set(path, parsed);
  if (cache.size > MAX_CACHED_RUNS) cache.delete(cache.keys().next().value!);
  return parsed;
}

function runsOf(names: string[], table: string): Run[] {
  const done = new Map(
    table
      .split('\n')
      .map((row) => row.split('\t'))
      .filter((cells) => cells.length >= 5)
      .map(([stamp, , start, end, exit]) => [stamp!, { start: iso(start), end: iso(end), exit: Number(exit) }]),
  );
  return names
    .flatMap((name) => {
      const stamp = RUN_FILE.exec(name)?.[1];
      if (!stamp) return [];
      const row = done.get(stamp);
      return [{ stamp, file: name, start: row?.start ?? stampTime(stamp), end: row?.end, exit: row?.exit }];
    })
    .sort((a, b) => a.stamp.localeCompare(b.stamp));
}

// Lines without a time of their own: the last time seen in the run, or a share of the run's span by position. The
// first time a line is given stays its time, never earlier than the line before it.
function timed(items: Item[], run: Run, now: number, times: Map<string, string>): Item[] {
  const start = Date.parse(run.start);
  const end = Math.max(start, run.end ? Date.parse(run.end) : now);
  let last: string | undefined;
  let previous = run.start;
  return items.map((item, index) => {
    if (item.at) last = item.at;
    let at = item.at ?? last ?? times.get(item.id);
    if (!at) {
      const share = new Date(start + ((end - start) * (index + 1)) / (items.length + 1)).toISOString();
      at = share < previous ? previous : share;
      times.set(item.id, at);
    }
    previous = at;
    return { ...item, at };
  });
}

// Consecutive steps with one verb collapse into one line that keeps the first step's id and time.
function grouped(items: Item[]): WorkLogEntry[] {
  const out: (WorkLogEntry & { verb?: string; files?: string[] })[] = [];
  for (const item of items) {
    const previous = out[out.length - 1];
    if (item.kind === 'step' && item.step) {
      const { verb, file } = item.step;
      if (previous?.verb === verb) {
        if (file && !previous.files!.includes(file)) previous.files!.push(file);
        previous.text = stepText(verb, previous.files!);
        continue;
      }
      const files = file ? [file] : [];
      out.push({ id: item.id, at: item.at!, kind: 'step', text: stepText(verb, files), verb, files });
    } else out.push({ id: item.id, at: item.at!, kind: 'message', text: item.text! });
  }
  return out.map(({ id, at, kind, text }) => ({ id, at, kind, text }));
}

/** The launcher folders in `dir` whose workspace is this ticket, each with that workspace. */
export async function ticketFolders(dir: string, ref: WorkRef): Promise<{ folder: string; workspace: string }[]> {
  if (!Number.isInteger(ref.issue) || ref.issue < 1) return [];
  const named = new RegExp(`^[a-z0-9]+-${ref.issue}$`, 'u');
  const found: { folder: string; workspace: string }[] = [];
  for (const name of (await readdir(dir).catch(() => [] as string[])).filter((entry) => named.test(entry))) {
    const folder = join(dir, name);
    const workspace = workspaceOf((await readText(join(folder, 'prepare.log'))) ?? '', ref);
    if (workspace) found.push({ folder, workspace });
  }
  return found;
}

async function runEntries(folder: string, run: Run, first: boolean, workspace?: string): Promise<WorkLogEntry[]> {
  const parsed = await parsedRun(join(folder, run.file), run.stamp, workspace);
  if (!parsed) return [];
  const begin: WorkLogEntry = {
    id: `run:${run.stamp}:start`,
    at: run.start,
    kind: 'step',
    text: first ? 'Started work' : 'Picked up the work again',
  };
  const items = timed(parsed.items, run, Date.now(), parsed.times);
  // The launcher's end time has whole-second precision, but log events carry milliseconds. Keep the end marker
  // after every entry in this run when the server and client sort and page by time, including grouped steps.
  const latest = items.reduce((time, item) => Math.max(time, Date.parse(item.at!)), Date.parse(begin.at));
  const finish: WorkLogEntry[] =
    run.end && run.exit !== undefined && !Number.isNaN(run.exit)
      ? [
          {
            id: `run:${run.stamp}:end`,
            at: new Date(Math.max(Date.parse(run.end), latest + 1)).toISOString(),
            kind: 'step',
            text: run.exit === 0 ? 'Finished this run' : 'This run stopped early',
          },
        ]
      : [];
  return [begin, ...grouped(items), ...finish];
}

/** When the ticket's first run at or after `since` started, by the launcher's own clock; undefined before it has one. */
export function createWorkerStartedAt(dir: string): (ref: WorkRef, since?: string) => Promise<string | undefined> {
  return async (ref, since) => {
    const starts: string[] = [];
    for (const { folder } of await ticketFolders(dir, ref)) {
      const files = await readdir(folder).catch(() => [] as string[]);
      const table = (await readText(join(folder, 'runs.tsv'))) ?? '';
      starts.push(...runsOf(files, table).map((run) => new Date(run.start).toISOString()));
    }
    return starts.sort().find((start) => !since || start >= since);
  };
}

// A run that died without its closing row stops counting once its log has been silent for this long.
const SILENT_MS = 60 * 60_000;

/** Whether a run of the ticket is still going: the launcher writes a run's row when it ends (#5211). */
export function createWorkerBusy(dir: string, now = Date.now): (ref: WorkRef) => Promise<boolean> {
  return async (ref) => {
    for (const { folder } of await ticketFolders(dir, ref)) {
      const files = await readdir(folder).catch(() => [] as string[]);
      const table = (await readText(join(folder, 'runs.tsv'))) ?? '';
      const last = runsOf(files, table).at(-1);
      if (!last || last.end) continue;
      const info = await lstat(join(folder, last.file)).catch(() => undefined);
      if (info && now() - info.mtimeMs < SILENT_MS) return true;
    }
    return false;
  };
}

/** When the ticket's worker last wrote to one of its run logs (#5195): the time of its last sign of life. */
export function createWorkerActiveAt(dir: string): (ref: WorkRef) => Promise<string | undefined> {
  return async (ref) => {
    const times: number[] = [];
    for (const { folder } of await ticketFolders(dir, ref))
      for (const name of (await readdir(folder).catch(() => [] as string[])).filter((file) => RUN_FILE.test(file)))
        times.push((await lstat(join(folder, name)).catch(() => undefined))?.mtimeMs ?? 0);
    const last = Math.max(0, ...times);
    return last > 0 ? new Date(last).toISOString() : undefined;
  };
}

/**
 * Reads a ticket's run history from `dir` (the launcher's state folder): every run of every folder whose workspace is
 * this ticket, oldest first, in plain words. A missing or unreadable folder reads as no history.
 */
export function createRunLogHistory(dir: string): (ref: WorkRef) => Promise<WorkLogEntry[]> {
  return async (ref) => {
    const runs: { folder: string; run: Run; workspace?: string }[] = [];
    for (const { folder, workspace } of await ticketFolders(dir, ref)) {
      const files = await readdir(folder).catch(() => [] as string[]);
      const table = (await readText(join(folder, 'runs.tsv'))) ?? '';
      for (const run of runsOf(files, table)) runs.push({ folder, run, workspace });
    }
    runs.sort((a, b) => a.run.start.localeCompare(b.run.start));
    const entries: WorkLogEntry[] = [];
    for (const [index, { folder, run, workspace }] of runs.entries())
      entries.push(...(await runEntries(folder, run, index === 0, workspace)));
    return entries.map((entry) => ({ ...entry, text: plainWords(entry.text) }));
  };
}
