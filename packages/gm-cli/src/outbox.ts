import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import {
  AgentOutboxLine,
  ChatPostPayload,
  Id,
  gameManifestSchema,
  type AgentOutboxLine as AgentOutboxLineValue,
} from '@ogm/contracts';

import { overlayDirectory, OverlayLayoutError } from '@ogm/contracts/overlay-layout';
import { CommandError, UsageError } from './command.js';

const MAX_LINE_BYTES = 64 * 1024;
const MAX_CLIP_BYTES = 25 * 1024 * 1024;

export function workspaceRoot(cwd: string, env?: NodeJS.ProcessEnv): string {
  try {
    if (!env) return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim();
    return execFileSync('/usr/bin/git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin' },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    throw new UsageError('not inside a git workspace', 'run gm from a game workspace');
  }
}

/**
 * The game's own folder: the nearest game manifest from `cwd` up to the workspace root. A root build recipe explicitly
 * identifies a standalone fork. If both root and nested directories could be games, do not guess which is registered.
 */
export function hasRootGame(root: string): boolean {
  if (overlayDirectory(root)) return true;
  if (existsSync(join(root, '.ogm-build.json')) || existsSync(join(root, 'gm.manifest.json'))) return true;
  if (!existsSync(join(root, 'package.json'))) return false;
  try {
    return gameManifestSchema.safeParse(JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))).success;
  } catch {
    return false;
  }
}

/** A fallback for a missing workspace must never turn an ambiguous game into a successful check. */
export class AmbiguousGameError extends CommandError {
  constructor() {
    super(
      'ambiguous game location: both the repository root and a nested folder may be games; run from the repository root for a standalone fork',
    );
  }
}

export function rethrowAmbiguousGame(error: unknown): void {
  if (error instanceof AmbiguousGameError || error instanceof OverlayLayoutError) throw error;
}

export function gameDir(cwd: string, root: string = workspaceRoot(cwd)): string {
  let dir = resolve(cwd);
  const top = resolve(root);
  if (overlayDirectory(top)) return top;
  // A root build recipe explicitly makes the entire checkout one fork.
  if (existsSync(join(top, '.ogm-build.json'))) return top;
  const prefix = top.endsWith(sep) ? top : top + sep;
  let candidate: string | undefined;
  while (dir !== top && dir.startsWith(prefix)) {
    // A generic package manifest does not displace an enclosing game's explicit marker.
    if (existsSync(join(dir, 'gm.manifest.json'))) {
      candidate = dir;
      break;
    }
    if (!candidate && existsSync(join(dir, 'package.json')) && existsSync(join(dir, 'manifest.json'))) candidate = dir;
    dir = dirname(dir);
  }
  if (
    candidate &&
    existsSync(join(top, 'package.json')) &&
    (hasRootGame(top) || existsSync(join(top, 'manifest.json')))
  )
    throw new AmbiguousGameError();
  return candidate ?? top;
}

/** OGM files live within the overlay while its game ownership still covers the whole fork. */
export function gameMetadataDir(cwd: string, root: string): string {
  return overlayDirectory(root) ?? gameDir(cwd, root);
}

/** The overlay folder of the fork `cwd` is in, for a command that works in `./`; null in any other layout. */
export function overlayFolder(cwd: string): string | null {
  let root: string;
  try {
    /* As workspaceRoot(cwd), but silent: such a command also runs outside a git workspace. */
    root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
  return overlayDirectory(root);
}

export function jobContext(options: { cwd: string; job?: string; environmentJob?: string | null }): {
  root: string;
  jobId: string;
} {
  const { root, jobId } = optionalJobContext(options);
  if (!jobId)
    throw new UsageError(
      'no job id: pass --job or run inside a build workspace',
      'gm chat post --job <id> --text "<one line>"',
    );
  return { root, jobId };
}

// The job when one is named (by flag, `GM_JOB` or `.gm/context/job.json`), else null: a host checkout or an aiur
// workspace has no build job.
export function optionalJobContext(options: { cwd: string; job?: string; environmentJob?: string | null }): {
  root: string;
  jobId: string | null;
} {
  const root = workspaceRoot(options.cwd);
  let jobId = options.job?.trim() || options.environmentJob?.trim();
  const contextFile = join(root, '.gm', 'context', 'job.json');
  if (!jobId) {
    let contents: string | undefined;
    try {
      contents = readFileSync(contextFile, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        // No context file: no job, which `jobContext` refuses with both supported ways to supply one.
      } else {
        throw new CommandError(`cannot read ${contextFile}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (contents !== undefined) {
      try {
        const parsed = JSON.parse(contents) as { job_id?: unknown };
        if (typeof parsed.job_id === 'string') jobId = parsed.job_id.trim();
      } catch {
        throw new UsageError(`${contextFile} is not valid JSON`, 'gm chat post --job <id> --text "<one line>"');
      }
      // A build workspace whose context names no job is broken, not a host checkout.
      if (!jobId) throw new UsageError(`${contextFile} has no job_id`, 'pass --job <id>');
    }
  }
  if (!jobId) return { root, jobId: null };
  if (!Id.safeParse(jobId).success)
    throw new UsageError(`invalid job id "${jobId}"`, 'use the job id from .gm/context/job.json');
  return { root, jobId };
}

export function appendOutboxLine(
  root: string,
  file: 'chat.jsonl' | 'command.jsonl' | 'scope.jsonl',
  input: AgentOutboxLineValue,
): void {
  const line = `${JSON.stringify(AgentOutboxLine.parse(input))}\n`;
  const bytes = Buffer.byteLength(line);
  if (bytes > MAX_LINE_BYTES)
    throw new UsageError(`outbox line exceeds ${MAX_LINE_BYTES} bytes`, 'shorten the message or options');
  const directory = join(root, '.gm', 'outbox');
  const path = join(directory, file);
  let handle: number | undefined;
  try {
    mkdirSync(directory, { recursive: true });
    handle = openSync(path, constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY, 0o600);
    if (writeSync(handle, line) !== bytes) throw new Error('short write');
  } catch (error) {
    throw new CommandError(`cannot append ${path}: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    if (handle !== undefined) closeSync(handle);
  }
}

export function copyOutboxMedia(root: string, source: string, kind: 'image' | 'clip' | 'poster'): string {
  const absolute = resolve(root, source);
  const expected = kind === 'clip' ? '.mp4' : '.png';
  if (extname(absolute).toLowerCase() !== expected)
    throw new UsageError(`${kind} must be a ${expected.slice(1)} file`, `choose a ${expected} file`);
  let handle: number | undefined;
  let size: number;
  try {
    const canonical = realpathSync(absolute);
    const fromRoot = relative(realpathSync(root), canonical);
    if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot))
      throw new UsageError(`${kind} must be inside the workspace`, `copy the ${kind} into the game workspace`);
    handle = openSync(canonical, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stats = fstatSync(handle);
    if (!stats.isFile()) throw new Error('not a file');
    size = stats.size;
  } catch (error) {
    if (handle !== undefined) closeSync(handle);
    if (error instanceof UsageError) throw error;
    throw new UsageError(`${kind} file not found: ${source}`, `check the ${kind} path`);
  }
  if (kind === 'clip' && size > MAX_CLIP_BYTES) {
    closeSync(handle);
    throw new UsageError('clip exceeds 25 MiB', 'trim or compress the clip to 25 MiB or less');
  }

  let bytes: Buffer;
  try {
    bytes = readFileSync(handle);
  } catch (error) {
    throw new CommandError(`cannot read ${source}: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    closeSync(handle);
  }
  const relativePath = `.gm/outbox/media/${createHash('sha256').update(bytes).digest('hex')}${expected}`;
  const destination = join(root, relativePath);
  try {
    mkdirSync(join(root, '.gm', 'outbox', 'media'), { recursive: true });
    writeFileSync(destination, bytes, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      try {
        if (readFileSync(destination).equals(bytes)) return relativePath;
      } catch (readError) {
        throw new CommandError(
          `cannot verify existing media at ${destination}: ${readError instanceof Error ? readError.message : String(readError)}`,
        );
      }
      throw new CommandError(`existing media at ${destination} does not match its content hash`);
    }
    throw new CommandError(
      `cannot copy media to ${destination}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return relativePath;
}

/** The job's chat posts by id, with what each carries: a text line, or an image or clip the creator can see. */
export function knownChatMessageIds(root: string, jobId: string): Map<string, ChatPostPayload> {
  const file = join(root, '.gm', 'outbox', 'chat.jsonl');
  let contents: string;
  try {
    contents = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
    throw new CommandError(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const ids = new Map<string, ChatPostPayload>();
  for (const raw of contents.split('\n')) {
    if (!raw.trim()) continue;
    try {
      const parsed = AgentOutboxLine.safeParse(JSON.parse(raw));
      if (!parsed.success || parsed.data.type !== 'chat.post' || parsed.data.job_id !== jobId) continue;
      const post = ChatPostPayload.safeParse(parsed.data.payload);
      if (post.success) ids.set(parsed.data.id, post.data);
    } catch {
      // A malformed prior line is not a valid media candidate.
    }
  }
  return ids;
}
