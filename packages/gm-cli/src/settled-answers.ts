import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CommandError, type GmContext } from './command.js';
import { api } from './commands/context/index.js';
import { answeredOverlap, sameText, type AnsweredEntry } from './decision-inventory.js';
import { DECISIONS_FILE, readDecisions } from './ledger/decisions.js';
import { gameMetadataDir, workspaceRoot } from './outbox.js';
import { answeredDecisions, type Comment } from './related-work.js';
import { ticketFor } from './ticket.js';

type Ask = { id?: string; topic: string; question: string };

/** An in-app answer (#2152): a Command this game put in its ledger and the app answered into `.gm/inbox/commands/`. */
function inAppAnswers(cwd: string, question: string): AnsweredEntry[] {
  const root = workspaceRoot(cwd);
  const inbox = join(root, '.gm', 'inbox', 'commands');
  return readDecisions(gameMetadataDir(cwd, root)).decisions.flatMap((entry) => {
    if (!sameText(entry.question, question)) return [];
    const file = join(inbox, `${entry.command}.json`);
    let value: { status?: unknown; option_id?: unknown; at?: unknown };
    try {
      value = JSON.parse(readFileSync(file, 'utf8')) as typeof value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new CommandError(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (value.status !== 'answered' || typeof value.option_id !== 'string') return [];
    return [
      {
        id: entry.command,
        area: entry.topic,
        question: entry.question,
        answer: value.option_id,
        answered_at: typeof value.at === 'string' ? value.at : '',
        answer_source: `in-app answer .gm/inbox/commands/${entry.command}.json (asked in ${DECISIONS_FILE})`,
      },
    ];
  });
}

const COMMENTS =
  '.[] | {body: (.body // ""), createdAt: .created_at, association: .author_association, url: .html_url} | tojson';

/** Relayed picks (#2152): the `## Answered decision` comments on this workspace's ticket that answer the question. */
async function relayedAnswers(ctx: GmContext, question: string): Promise<AnsweredEntry[]> {
  let ticket: string;
  try {
    ticket = await ticketFor(ctx);
  } catch {
    return [];
  }
  let comments: Comment[];
  try {
    comments = await api<Comment>(ctx, `repos/{owner}/{repo}/issues/${ticket}/comments?per_page=100`, COMMENTS);
  } catch (error) {
    ctx.err(
      `warning: relayed answers on #${ticket} were not checked (${error instanceof Error ? error.message : String(error)}); read its "Answered decision" comments before asking`,
    );
    return [];
  }
  return answeredDecisions(comments)
    .filter((answer) => sameText(answer.question, question))
    .map((answer) => ({
      id: answer.id || `#${ticket}`,
      area: '',
      question: answer.question,
      answer: answer.answer,
      answered_at: answer.at,
      answer_source: answer.url || `ticket #${ticket}`,
    }));
}

/**
 * Every settled answer this Command would repeat, across the stores a worker can read (#2134, #2152): the game's
 * decision inventory, in-app answers to its earlier Commands, and the relay's answers on the ticket. `related` are
 * inventory answers that only share the topic.
 */
export async function settledAnswers(
  ctx: GmContext,
  ask: Ask,
): Promise<{ repeats: AnsweredEntry[]; related: AnsweredEntry[] }> {
  const inventory = answeredOverlap(ctx.cwd, ask);
  if (inventory.repeats.length > 0) return inventory;
  const inApp = inAppAnswers(ctx.cwd, ask.question);
  const repeats = inApp.length > 0 ? inApp : await relayedAnswers(ctx, ask.question);
  return { repeats, related: inventory.related };
}
