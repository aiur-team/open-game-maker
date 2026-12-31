/**
 * The role code of packages/game-repo-template, read from its TypeScript source: a workflow and a session's first
 * prompt have no time for an install or a build (#4682). Those files use Node's own modules only.
 */
import { execFile } from 'node:child_process';
import { registerHooks } from 'node:module';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

registerHooks({
  resolve(specifier, context, next) {
    const source = context.parentURL?.endsWith('.ts') && specifier.startsWith('.') && specifier.endsWith('.js');
    return next(source ? `${specifier.slice(0, -3)}.ts` : specifier, context);
  },
});

const from = (name) => import(`../../packages/game-repo-template/src/${name}.ts`);
export const { readAreas, readRoles, skillsConfig } = await from('roles');
export const { readLabelAliases } = await from('skill-aliases');
export const { readCapabilities } = await from('skill-routing');
export const { labelTickets, readTicket } = await from('ticket-github');
export const { PreloadError, preloadText } = await from('preload');

const run = promisify(execFile);
export const gh = (timeout) => async (args) => {
  const env = { ...process.env, GH_PROMPT_DISABLED: '1' };
  return (await run('gh', args, { cwd: ROOT, env, timeout, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 }))
    .stdout;
};
