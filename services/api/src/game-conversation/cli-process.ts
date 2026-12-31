import { spawn } from 'node:child_process';

/** The backend certainly produced no answer (it could not start or reported its own refusal, such as a usage floor). */
export class BackendRefused extends Error {
  override name = 'BackendRefused';
}

type Output = { stdout: string; code: number | null };
type Question = { stdin: string; signal: AbortSignal; done?: (out: string) => boolean };
export type CliProcess = {
  /** False once it has ended by itself. */
  isAlive(): boolean;
  /** Writes the question, and resolves with the stdout once `done` accepts it or the process exits. Only once. */
  answer(question: Question): Promise<Output>;
  /** Ends its whole group: a login's session hooks can keep the CLI alive after it answers. */
  stop(): void;
};

/** Starts a CLI that reads its question later. */
export function startCli(bin: string, args: string[], at: { env: NodeJS.ProcessEnv; cwd: string }): CliProcess {
  const child = spawn(bin, args, { ...at, detached: true, stdio: ['pipe', 'pipe', 'ignore'] });
  let stdout = '';
  let ended: { error: unknown } | { code: number | null } | undefined;
  let changed = () => {};
  const end = (how: NonNullable<typeof ended>) => {
    ended ??= how;
    changed();
  };
  child.on('error', (error) => end({ error: new BackendRefused(error.message) }));
  child.on('close', (code) => end({ code }));
  child.stdin.on('error', () => undefined);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk;
    changed();
  });
  const kill = (signal: NodeJS.Signals) => {
    try {
      if (child.pid) process.kill(-child.pid, signal);
    } catch {
      /* already gone */
    }
  };
  const stop = () => {
    kill('SIGTERM');
    // A hook that ignores SIGTERM must not outlive the turn.
    setTimeout(() => kill('SIGKILL'), 3_000).unref();
  };
  return {
    isAlive: () => ended === undefined,
    stop,
    answer: ({ stdin, signal, done }) =>
      new Promise<Output>((resolve, reject) => {
        const check = () => {
          if (signal.aborted) reject(signal.reason);
          else if (done?.(stdout)) resolve({ stdout, code: null });
          else if (ended && 'error' in ended) reject(ended.error);
          else if (ended) resolve({ stdout, code: ended.code });
          else return;
          signal.removeEventListener('abort', check);
          changed = () => {};
          stop();
        };
        changed = check;
        signal.addEventListener('abort', check, { once: true });
        child.stdin.end(stdin);
        check();
      }),
  };
}

/** Runs a CLI once, on this question. */
export async function runCli(
  bin: string,
  args: string[],
  { env, cwd, ...question }: Question & { env: NodeJS.ProcessEnv; cwd: string },
): Promise<Output> {
  question.signal.throwIfAborted();
  return startCli(bin, args, { env, cwd }).answer(question);
}
