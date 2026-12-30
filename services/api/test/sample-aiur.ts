import { AiurHttpError, type Decision, type DecisionAnswer } from '@ogm/aiur-client';

import type { ChatJob } from '../src/app/registry.js';
import { getChatRow, parseCommand } from '../src/build-chat/store.js';
import type { startBrowserSystem } from './browser-system-harness.js';

type Deps = Awaited<ReturnType<typeof startBrowserSystem>>['deps'];

/** How the stand-in answers a sent review: `accept` (default), `refuse` (someone else's answer wins) or `offline`. */
export type SampleSend = 'accept' | 'refuse' | 'offline';

const SLUG = 'sample-aiur';

/**
 * A stand-in for the Aiur link of the sample's question jobs, so Send can be tried without Aiur. The sample still runs
 * with Aiur off; only these jobs get a link, and its client answers the way `OGM_SAMPLE_SEND` says.
 */
export function linkSampleQuestions(
  deps: Deps,
  questions: { jobId: string; rowId: string }[],
  mode: SampleSend = 'accept',
) {
  const jobIds = questions.map(({ jobId }) => jobId);
  const stored = (id: string) =>
    questions
      .map(({ rowId }) => getChatRow(deps.sqlite, rowId))
      .map((row) => (row ? parseCommand(row) : null))
      .find((command) => command?.decision_id === id);
  const decisions = new Map<string, Decision>();
  // Aiur's copy of the question: the same words and options the app stored.
  const decision = (id: string, version: number, option?: string): Decision =>
    ({
      ...{ decision_id: id, version, ticket: { identifier: '42' }, kind: 'direction_checkpoint' },
      ...{ authority: 'supervisor_allowed', blocking: true, reversibility: 'reversible' },
      ...{
        question: stored(id)?.question ?? '',
        options: stored(id)?.options.map(({ id, label }) => ({ id, label })) ?? [],
      },
      ...{ context: { long_context_markdown: '' }, created_at: new Date().toISOString() },
      ...(option === undefined
        ? { decision_status: 'open' }
        : { decision_status: 'decided', answer: { selected_option_id: option } }),
    }) as unknown as Decision;
  const answer_ = async (id: string, answer: DecisionAnswer & { expected_version?: number }) => {
    if (mode === 'offline') throw new TypeError('fetch failed');
    if (mode === 'refuse') throw new AiurHttpError(409, 'version_conflict', 'answered elsewhere', SLUG);
    const done = decision(id, (answer.expected_version ?? 1) + 1, answer.option ?? '');
    decisions.set(id, done);
    return done;
  };
  const client = {
    message: async () => ({ request_id: 'r_sample' }),
    progress: async () => [],
    decisions: async () => [],
    decision: async (id: string) => decisions.get(id) ?? decision(id, 1),
    decide: async (id: string, answer: DecisionAnswer & { expected_version?: number }) => answer_(id, answer),
    answerAsCreator: async (id: string, answer: DecisionAnswer & { expected_version?: number }) => {
      await answer_(id, answer);
    },
  };
  const jobs = deps.registry.chatJobs!;
  deps.registry.chatJobs = {
    ...jobs,
    async get(jobId: string): Promise<ChatJob | null> {
      const job = await jobs.get(jobId);
      return job && jobIds.includes(jobId) ? { ...job, aiur: { daemonSlug: SLUG, ticket: '42' } } : job;
    },
  };
  deps.registry.aiurClientFor = (slug) => (slug === SLUG ? (client as never) : null);
}
