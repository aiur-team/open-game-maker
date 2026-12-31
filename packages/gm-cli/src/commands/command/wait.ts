import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { workspaceRoot } from '../../outbox.js';

const COMMAND_ID = /^[A-Za-z0-9_-]{1,128}$/;

type Receipt =
  | { status: 'answered'; text: string; words?: string }
  | { status: 'moot' }
  | { status: 'stored' }
  | { status: 'refused'; reason: string };

/** Said when the app never took a question from this workspace's outbox (#4919). */
export const notStored = (id: string) =>
  `The app has not stored question ${id}: no server has read this workspace's outbox. Its build job may have no registered workspace, or the server is down; once the server reads the outbox, \`gm command wait ${id}\` finds it.`;

function answer(file: string): Receipt | null {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as {
      status?: unknown;
      option_id?: unknown;
      answer?: unknown;
      reason?: unknown;
    };
    if (value.status === 'moot') return { status: 'moot' };
    if (value.status === 'stored') return { status: 'stored' };
    if (value.status === 'refused')
      return { status: 'refused', reason: typeof value.reason === 'string' ? value.reason : 'The app refused it.' };
    // The option first, for scripts; then what the creator wrote, when the server passed it on (#4919).
    if (value.status === 'answered' && typeof value.option_id === 'string' && value.option_id)
      return {
        status: 'answered',
        text: value.option_id,
        ...(typeof value.answer === 'string' && value.answer ? { words: value.answer } : {}),
      };
    // An answer without an option is still the answer: the creator turned every option down or wrote their own (#4850).
    if (value.status === 'answered')
      return {
        status: 'answered',
        text:
          typeof value.answer === 'string' && value.answer
            ? value.answer
            : 'Answered without picking one option; read the answer on the decision.',
      };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) {
      // The writer may not have created or finished replacing the file yet.
      return null;
    }
    throw new CommandError(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return null;
}

/** What the app last said about a question in this workspace's inbox, or null when it said nothing yet. */
export function receipt(root: string, id: string): Receipt | null {
  const inbox = join(root, '.gm', 'inbox');
  // An answer written before #571 sits in `.gm/inbox/checkpoints/`; read it for one release, with the alias.
  return answer(join(inbox, 'commands', `${id}.json`)) ?? answer(join(inbox, 'checkpoints', `${id}.json`));
}

/** The first receipt within `ms`, or null when the app said nothing in that time. */
export async function firstReceipt(root: string, id: string, ms: number): Promise<Receipt | null> {
  const until = Date.now() + ms;
  let said = receipt(root, id);
  while (said === null && Date.now() < until) {
    await sleep(Math.min(200, until - Date.now()));
    said = receipt(root, id);
  }
  return said;
}

// Whether the question went out through this workspace's outbox; one asked only through Aiur gets no receipt.
function inOutbox(root: string, id: string): boolean {
  const file = join(root, '.gm', 'outbox', 'command.jsonl');
  return existsSync(file) && readFileSync(file, 'utf8').includes(`"command_id":${JSON.stringify(id)}`);
}

export const command: GmCommand = {
  name: 'command wait',
  summary: 'wait for the creator answer to a command or decision',
  usage: '<command_id|decision_id> [--timeout <seconds>]',
  example: 'command wait cp_01JBX2R1A2B3C4D5E6F7G8H9JK --timeout 600',
  flags: {
    timeout: { type: 'number', default: 600, help: 'seconds to wait before exit 3' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1 || !COMMAND_ID.test(args[0] ?? ''))
      throw new UsageError('command wait needs one safe command or decision id', 'gm command wait <id>');
    const timeout = typeof flags.timeout === 'number' ? flags.timeout : 600;
    const root = workspaceRoot(ctx.cwd);
    const id = args[0]!;
    const deadline = Date.now() + timeout * 1000;
    // The relay reads an outbox within seconds; half a minute without a receipt means no server reads it.
    const storeBy = Date.now() + Math.min(30, timeout) * 1000;
    let stored = false;
    for (;;) {
      const found = receipt(root, id);
      if (found?.status === 'refused') {
        ctx.err(found.reason);
        return EXIT.failed;
      }
      if (found !== null) stored = true;
      if (!stored && Date.now() >= storeBy && inOutbox(root, id)) {
        ctx.err(notStored(id));
        return EXIT.failed;
      }
      if (found?.status === 'answered') {
        ctx.out(found.text);
        if (found.words) ctx.out(found.words);
        return EXIT.ok;
      }
      if (found?.status === 'moot') {
        ctx.err('command is moot');
        return EXIT.moot;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        ctx.err(`no answer after ${timeout} s; make sure the emit_event call was made`);
        return EXIT.timeout;
      }
      await sleep(Math.min(2000, remaining));
    }
  },
};
