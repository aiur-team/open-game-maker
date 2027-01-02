import type { GmContext } from './command.js';
import { workRead } from './work-io.js';
import { progressAsk, progressRequest } from './work-progress-api.js';

type Ref = { repo: string; issue: number };

/** Lanes in which an agent has nothing to report: it waits for the creator, is paused or was stopped. */
const WAITS = /^(agent:(human-review|paused|parked|cancelled)|hold($|:))/;

/** The ticket a checkout works on: the number that starts its branch's last part, in the repository it came from. */
export async function checkoutTicket(ctx: GmContext): Promise<Ref | null> {
  const branch = (await workRead(ctx, 'git', ['branch', '--show-current'])).trim();
  const origin = (await workRead(ctx, 'git', ['remote', 'get-url', 'origin'])).trim();
  const issue = /\/([1-9]\d*)(?:-[^/]*)?$/.exec(branch)?.[1];
  const repo = /[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(origin)?.[1];
  return issue && repo ? { repo, issue: Number(issue) } : null;
}

async function working(ctx: GmContext, { repo, issue }: Ref): Promise<boolean> {
  const jq = '{state, labels: [.labels[].name], pull: (.pull_request != null)}';
  const read = JSON.parse(await workRead(ctx, 'gh', ['api', `repos/${repo}/issues/${issue}`, '--jq', jq])) as {
    state: string;
    labels: string[];
    pull: boolean;
  };
  return read.state === 'open' && !read.pull && !read.labels.some((label) => WAITS.test(label));
}

/**
 * What an agent's Stop hook answers when its turn ends (#3934): the question, when the agent has been quiet for ten
 * minutes on a ticket still being worked on. It is asked once a turn: an agent that ends the turn it was asked in
 * without a number is recorded for the hourly check. Whatever cannot be read lets the turn end.
 */
export async function turnEnd(
  ctx: GmContext,
  event: { stop_hook_active?: boolean },
  ticket?: Ref,
  agent = 'worker',
): Promise<{ decision: 'block'; reason: string } | null> {
  try {
    const ref = ticket ?? (await checkoutTicket(ctx));
    const ask = ref && (await progressAsk(ctx, ref.repo, ref.issue));
    if (!ask || !(await working(ctx, ref))) return null;
    if (event.stop_hook_active !== true) return { decision: 'block', reason: `Your turn has ended${ask}` };
    await progressRequest(ctx, '', { ...ref, agent, failed: { step: 'turn_end', error: 'no_report' } });
  } catch {
    /* A turn never hangs on its report. */
  }
  return null;
}
