import { spawn } from 'node:child_process';

import { CommandError } from '../command.js';

const GRACE_MS = 250;

function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
}

/** Do not release the import lock until every process still in the build's group has been stopped. */
export async function runRecipeStep(
  command: string,
  args: string[],
  cwd: string,
  env: Record<string, string | undefined>,
  timeout: number,
  phase: 'install' | 'build' | 'conformance',
  index: number,
): Promise<void> {
  if (process.platform === 'win32') throw new CommandError('import builds require a Unix process-group environment');
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: 'ignore', detached: true });
    let timedOut = false;
    let failedToStart = false;
    let interrupted: NodeJS.Signals | undefined;
    let hardStop: NodeJS.Timeout | undefined;
    const stopGroup = () => {
      if (child.pid && signalGroup(child.pid, 'SIGTERM') && !hardStop) {
        hardStop = setTimeout(() => signalGroup(child.pid!, 'SIGKILL'), GRACE_MS);
      }
    };
    const interrupt = (signal: NodeJS.Signals) => {
      if (interrupted) return;
      interrupted = signal;
      stopGroup();
    };
    const onSigint = () => interrupt('SIGINT');
    const onSigterm = () => interrupt('SIGTERM');
    process.on('SIGINT', onSigint);
    process.on('SIGTERM', onSigterm);
    const deadline = setTimeout(() => {
      timedOut = true;
      stopGroup();
    }, timeout);
    child.once('error', () => {
      failedToStart = true;
    });
    child.once('close', (code) => {
      clearTimeout(deadline);
      if (hardStop) clearTimeout(hardStop);
      const finish = (leftChildren: boolean) => {
        process.off('SIGINT', onSigint);
        process.off('SIGTERM', onSigterm);
        if (interrupted || timedOut || failedToStart || code !== 0 || leftChildren) {
          const reason = interrupted
            ? `interrupted by ${interrupted}`
            : timedOut
              ? 'timed out'
              : failedToStart
                ? 'could not start'
                : leftChildren && code === 0
                  ? 'left processes running'
                  : `exited with ${code ?? 'a signal'}`;
          reject(new CommandError(`recipe step failed: ${phase} step ${index + 1} (${reason})`));
        } else resolve();
      };
      if (!child.pid || !signalGroup(child.pid, 'SIGTERM')) {
        finish(false);
        return;
      }
      setTimeout(() => {
        signalGroup(child.pid!, 'SIGKILL');
        finish(true);
      }, GRACE_MS);
    });
  });
}
