import { spawnSync } from 'node:child_process';
import { CommandError } from '../command.js';

export type SplitGit = {
  bytes(args: string[], input?: string | Uint8Array): Buffer;
  text(args: string[], input?: string | Uint8Array): string;
  ok(args: string[]): boolean;
};

/** A hook's or caller's GIT_DIR and the like would point git at another repository than the one named here. */
const withoutRepository = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !/^GIT_(?!CONFIG)/u.test(name)));

/** Git in one repository. A fetch that wants credentials fails instead of prompting. `own` holds git's own variables. */
export function splitGit(directory: string, env: NodeJS.ProcessEnv, own: Record<string, string> = {}): SplitGit {
  const spawn = (args: string[], input?: string | Uint8Array) =>
    spawnSync('git', ['-C', directory, ...args], {
      input,
      maxBuffer: 2 ** 31 - 1,
      env: { ...withoutRepository(env), GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', ...own },
    });
  const bytes = (args: string[], input?: string | Uint8Array) => {
    const result = spawn(args, input);
    if (result.status !== 0)
      throw new CommandError(
        `git ${args[0]} failed in ${directory}: ${result.error?.message ?? result.stderr.toString().trim().slice(-400)}`,
      );
    return result.stdout;
  };
  return {
    bytes,
    text: (args, input) => bytes(args, input).toString('utf8').trim(),
    ok: (args) => spawn(args).status === 0,
  };
}
