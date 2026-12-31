import { CommandRequestPayload, type AgentOutboxLine } from '@ogm/contracts';

import type { OutboxContext } from '../build-chat/outbox-handlers.js';
import { getChatRow, insertChatRow, type StoredCommand } from '../build-chat/store.js';
import { appDecisionId } from './app-owned.js';
import { createInboxWriter } from './inbox.js';

export const type = 'command.request';
// `gm checkpoint open` before #571 wrote `checkpoint.open` lines keyed `checkpoint_id`; a job running across the upgrade
// still has them. Read them for one release, with the CLI alias; delete with it.
export const aliasTypes = ['checkpoint.open'];

function upgraded(payload: unknown): unknown {
  if (typeof payload !== 'object' || payload === null || !('checkpoint_id' in payload)) return payload;
  const { checkpoint_id, ...rest } = payload as Record<string, unknown>;
  return { ...rest, command_id: checkpoint_id };
}

// The asking agent reads this in `gm command wait`: a question it cannot have shown is refused there, never dropped.
async function tell(
  ctx: OutboxContext,
  line: AgentOutboxLine,
  commandId: unknown,
  status: 'stored' | 'refused',
  reason?: string,
) {
  if (typeof commandId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(commandId)) return;
  const record = {
    command_id: commandId,
    decision_id: '',
    status,
    ...(reason ? { reason } : {}),
    at: new Date().toISOString(),
  };
  await createInboxWriter({ sqlite: ctx.sqlite, log: ctx.log }).write(line.job_id, record);
}

const refusal = (why: string) => `The app did not store this question: ${why}.`;
const NEEDS_PLAY =
  'it needs a published play link (pass --play-link /play/<slug>, /live/<slug>/<ticket>, /<slug>/build/<code> or /g/<game>?build=<id> once a playable build exists)';

export async function handle(line: AgentOutboxLine, ctx: OutboxContext): Promise<void> {
  if (getChatRow(ctx.sqlite, line.id) !== null) return;
  const raw = line.type === type ? line.payload : upgraded(line.payload);
  const parsed = CommandRequestPayload.safeParse(raw);
  const commandId = (raw as { command_id?: unknown } | null)?.command_id;
  if (!parsed.success) {
    const play = parsed.error.issues.some(({ path }) => path[0] === 'play_url');
    const first = parsed.error.issues[0];
    await tell(
      ctx,
      line,
      commandId,
      'refused',
      refusal(play ? NEEDS_PLAY : `${first?.path.join('.') || 'the question'}: ${first?.message}`),
    );
    throw parsed.error;
  }
  const payload = parsed.data;
  const options = payload.options.map((option) => {
    if (option.media_id === undefined) return option;
    const media = getChatRow(ctx.sqlite, option.media_id);
    if (media?.jobId === line.job_id) return option;
    ctx.log({
      event: 'command-media-rejected',
      jobId: line.job_id,
      commandId: payload.command_id,
      mediaId: option.media_id,
      reason: media === null ? 'media_unknown' : 'job_mismatch',
    });
    const withoutMedia = { ...option };
    delete withoutMedia.media_id;
    return withoutMedia;
  });
  const appOwned = (await ctx.appOwnsQuestions?.()) === true;
  // The list cannot show a question with nothing to look at or play; where the app owns it, say so instead (Aiur
  // verifies its own).
  if (appOwned && !payload.play_url && !payload.text_only && !payload.choice_kind) {
    ctx.log({ event: 'command-refused', jobId: line.job_id, commandId: payload.command_id, reason: 'no_kind' });
    return tell(
      ctx,
      line,
      payload.command_id,
      'refused',
      refusal(
        'it has no kind and no play link, so nothing can show it (pass --choice-kind media, confirmation or verdict, or a published --play-link)',
      ),
    );
  }
  const command: StoredCommand = {
    command_id: payload.command_id,
    decision_id: appOwned ? appDecisionId(payload.command_id) : '',
    ...(appOwned ? { version: 1 } : {}),
    question: payload.question,
    options,
    ...(payload.recommend === undefined ? {} : { recommend: payload.recommend }),
    blocking: payload.blocking,
    ...(payload.pick === undefined ? {} : { pick: payload.pick }),
    ...(payload.topic === undefined ? {} : { topic: payload.topic }),
    ...(payload.play_url === undefined ? {} : { play_url: payload.play_url }),
    ...(payload.choice_kind === undefined ? {} : { choice_kind: payload.choice_kind }),
    ...(payload.text_only ? { text_only: true as const } : {}),
    status: 'open',
  };
  const { inserted } = insertChatRow(ctx.sqlite, {
    id: line.id,
    jobId: line.job_id,
    at: line.at,
    actor: 'agent',
    kind: 'command',
    text: payload.question,
    command,
  });
  if (!inserted) return;
  await tell(ctx, line, payload.command_id, 'stored');
  ctx.publish(line.job_id);
}
