import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { passingPlayResult, playCheckArgs, type PlayGateConfig } from './play-gate.ts';

const exec = promisify(execFile);

/** Two discovery workers may check URLs within this tick's overall phone-check budget. */
export function hostPlayCheck(config?: PlayGateConfig) {
  let deadline: number | undefined;
  return async ({ url }: { url: string }): Promise<string | undefined> => {
    const args = playCheckArgs(url, config);
    deadline ??= Date.now() + 180_000;
    const remaining = deadline - Date.now();
    if (!args || !config || remaining < 90_000) return undefined;
    try {
      const result = await exec(
        'timeout',
        ['--kill-after=5s', `${Math.min(120, Math.floor(remaining / 1000))}s`, config.command, ...args],
        {
          encoding: 'utf8',
          maxBuffer: 4 * 1024 * 1024,
        },
      );
      const report = JSON.parse(result.stdout) as Parameters<typeof passingPlayResult>[1];
      if (!passingPlayResult(url, report)) return undefined;
      const verified = new URL(url);
      if (verified.pathname.startsWith('/live/')) {
        const generation = String(report.generation);
        if (verified.searchParams.has('generation') && verified.searchParams.get('generation') !== generation)
          return undefined;
        verified.searchParams.set('generation', generation);
      }
      return verified.href;
    } catch {
      return undefined;
    }
  };
}
