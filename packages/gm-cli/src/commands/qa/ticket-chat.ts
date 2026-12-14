import { homedir } from 'node:os';
import { join } from 'node:path';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { ticketChat, ticketChatPassed } from '../../qa-ticket-chat.js';
import { readEnvFile } from '../publish/index.js';

// The run seeds Commands on the QA game, and the review E2E clears every Command there when it starts, so the two
// share its lock.
const LOCK_WAIT_MS = 30 * 60_000;

export const command: GmCommand = {
  name: 'qa ticket-chat',
  summary:
    "send text and an image to a running QA ticket, open the worker's media reply and give a verdict in its chat",
  usage: '[--api <url>]',
  example: 'qa ticket-chat',
  flags: {
    'creator-only': { type: 'boolean', help: 'check creator messages; owner replies and verdicts are not checked' },
    api: { type: 'string', help: 'the API the host reaches (default: http://127.0.0.1:<OGM_API_PORT>)' },
  },
  async run(ctx, args, flags) {
    if (args.length > 0) throw new UsageError(`unexpected argument ${args[0]}`, 'gm help qa ticket-chat');
    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    const api = readEnvFile(join(envDir, 'api.env'));
    const qa = readEnvFile(join(envDir, 'qa.env'));
    const apiUrl =
      (flags.api as string | undefined) ?? (api.OGM_API_PORT ? `http://127.0.0.1:${api.OGM_API_PORT}` : '');
    const done = (code: number) => {
      ctx.out(`exit=${code} ${flags['creator-only'] === true ? 'qa-ticket-chat-creator' : 'qa-ticket-chat'}`);
      return code;
    };
    const missing = [
      !apiUrl && 'OGM_API_PORT (api.env)',
      !api.OGM_INTERNAL_TOKEN && 'OGM_INTERNAL_TOKEN (api.env)',
      !(qa.OGM_QA_SESSION_COOKIE_NAME && qa.OGM_QA_SESSION_COOKIE) &&
        'the QA session (qa.env: run ops/bin/ogm-qa-session)',
    ].filter(Boolean);
    if (missing.length) {
      ctx.err(`qa ticket-chat: missing ${missing.join(', ')} in ${envDir}`);
      return done(EXIT.failed);
    }
    if (qa.OGM_QA_SESSION_EXPIRES && Date.parse(qa.OGM_QA_SESSION_EXPIRES) <= Date.now()) {
      ctx.err('qa ticket-chat: the QA session expired; run ops/bin/ogm-qa-session');
      return done(EXIT.failed);
    }
    let steps: Awaited<ReturnType<typeof ticketChat>>;
    let lock: { release(): void } | undefined;
    try {
      const { acquireSlot } = await import('@ogm/gm-verify');
      const waitMs = Number(ctx.env?.OGM_QA_LOCK_WAIT_MS) || LOCK_WAIT_MS;
      lock = await acquireSlot({
        runtimeDir: join(envDir, 'qa-review-e2e-lock'),
        slots: 1,
        waitMs,
        pollMs: 1_000,
      }).catch((error: Error) => {
        if (!error.message.startsWith('no free capture slot')) throw error;
        throw new Error(`another QA run still held the QA game after ${waitMs} ms`);
      });
      steps = await ticketChat({
        api: apiUrl.replace(/\/$/, ''),
        internalToken: api.OGM_INTERNAL_TOKEN!,
        cookie: { name: qa.OGM_QA_SESSION_COOKIE_NAME!, value: qa.OGM_QA_SESSION_COOKIE! },
        run: `chat-${Date.now().toString(36)}`,
        creatorOnly: flags['creator-only'] === true,
      });
    } catch (error) {
      ctx.err(`qa ticket-chat: ${(error as Error).message}`);
      return done(EXIT.failed);
    } finally {
      lock?.release();
    }
    const ok = ticketChatPassed(steps, flags['creator-only'] === true);
    if (flags['creator-only'] === true && !ctx.json) ctx.out('owner reply and verdict: unchecked');
    if (ctx.json)
      printJson(ctx, { ok, steps, ...(flags['creator-only'] === true ? { ownerVerdict: 'unchecked' } : {}) });
    else
      for (const step of steps)
        ctx.out(`${step.name} ${step.ok ? `pass${step.detail ? `: ${step.detail}` : ''}` : `fail: ${step.failure}`}`);
    return done(ok ? EXIT.ok : EXIT.failed);
  },
};
