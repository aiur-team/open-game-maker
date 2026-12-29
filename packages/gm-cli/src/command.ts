import type { OutsideWork } from './publish-outside.js';

export type FlagSpec = Record<
  string,
  { type: 'string' | 'number' | 'boolean'; default?: unknown; help: string; multiple?: boolean; short?: string }
>;

export type GmConfig = {
  eventsFile?: string;
  jobId?: string;
  aiurIssue?: number;
  aiurRunId?: string;
  sandbox?: boolean;
  verifySoftwareGl: boolean;
  verifySoftwareGlConfigured?: boolean;
  verifyQueue: boolean;
  runtimeDir?: string;
};

export type GmContext = {
  cwd: string;
  assetsRoot: string | null;
  skillsDir: string | null;
  config: GmConfig;
  /** Executable-only backstop for a wedged browser transport. */
  onTestTimeout?: (exitCode?: number) => void;
  json: boolean;
  limit: number;
  fields: string[] | null;
  out: (line: string) => void;
  err: (line: string) => void;
  emit(event: string, payload: unknown, jobId?: string): void;
  /** `OGM_BLOB_ROOT`, resolved against cwd; null when unset. */
  blobRoot: string | null;
  /** A game daemon's route to the blob store (`OGM_INTERNAL_URL` + `OGM_HOOK_SECRET_FILE`); used when blobRoot is null. */
  blobApi?: { url: string; secretFile: string } | null;
  /** `OGM_BLOCKLIST_FILE`, resolved against cwd; null when unset. */
  blocklistFile: string | null;
  /** Partial asset tree supplied to a publish sandbox; never authority for a release. */
  stagedAssetsRoot?: string;
  /** Original checkout used to verify inventory copied into a private export workspace. */
  inventorySourceRoot?: string;
  /** Set by the studio's worker while `gm publish` builds a change from outside (#4698). */
  outsideChange?: OutsideWork;
  /** The raw environment, for a command that reads its own names through `@ogm/config` (so a bad value fails only it). */
  env?: Record<string, string | undefined>;
  /** The user's home directory; host commands find `~/.config/ogm/env` and scratch state under it. */
  home?: string;
};

/** One file per command under `src/commands/<namespace>/<cmd>.ts`, exporting `command`. */
export type GmCommand = {
  name: string;
  summary: string;
  usage?: string;
  example?: string;
  flags: FlagSpec;
  /** Left out of `gm help`: an old name kept working for one release. */
  hidden?: boolean;
  run(ctx: GmContext, args: string[], flags: Record<string, unknown>): Promise<number>;
};

/** Exit codes: 0 ok, 1 a check failed, 2 refused, 3 timed out, 4 became moot, 75 host problem (retry later). */
export const EXIT = { ok: 0, failed: 1, usage: 2, timeout: 3, moot: 4, host: 75 } as const;

/** Refusal or bad usage: printed as one line `<cause>. Try: <suggestion>` and exit 2. */
export class UsageError extends Error {
  constructor(
    readonly cause: string,
    readonly suggestion: string,
  ) {
    super(`${cause}. Try: ${suggestion}`);
    this.name = 'UsageError';
  }
}

/** An expected command failure whose one-line message should be printed with exit 1. */
export class CommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommandError';
  }
}

/**
 * A failure whose message is the whole answer; anything else is a fault and keeps its stack. The release commit map's
 * error goes by name, so that starting `gm` does not load its schema.
 */
export const isExpected = (error: unknown): error is Error =>
  error instanceof UsageError ||
  error instanceof CommandError ||
  (error instanceof Error && error.name === 'RepoMoveError');
export { qaAppOrigin, qaAppOriginOrEmpty } from './qa-origin.js';
