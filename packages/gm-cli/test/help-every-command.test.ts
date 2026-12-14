import { describe, expect, it } from 'vitest';

import { COMMANDS_DIR, loadCommands } from '../src/cli.js';
import { gm } from './helpers.js';

/* #1792: `gm help perf`, `gm shot --help` and others hung or ran the command, costing workers turns. Help must print
   usage and exit at once, so each call gets a deadline (wide enough for host load; a hang never ends); commands are
   imported once up front, outside it. */
const DEADLINE_MS = 10_000;

function withDeadline<T>(label: string, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} did not print help within ${DEADLINE_MS} ms`)), DEADLINE_MS);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

describe('every command prints help and exits', async () => {
  const names = [...(await loadCommands(COMMANDS_DIR)).keys()].sort();

  it('registers the commands workers reported hanging', () => {
    expect(names).toEqual(expect.arrayContaining(['perf', 'build assets', 'shot', 'live-build', 'decide']));
  });

  it.each(names.flatMap((name) => [`help ${name}`, `${name} --help`]))(
    'gm %s',
    async (call) => {
      const result = await withDeadline(`gm ${call}`, gm(call.split(' ')));
      const name = call.replace(/^help | --help$/g, '');
      expect(result.err).toEqual([]);
      expect(result.code).toBe(0);
      expect(result.out[0]).toMatch(new RegExp(`^usage: gm ${name}(?: |$)`));
    },
    15_000,
  );
});
