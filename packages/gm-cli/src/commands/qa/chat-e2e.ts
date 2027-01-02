import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

import { EXIT, qaAppOrigin, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { requireCatalogueDeployment } from '../../qa-catalogue-check.js';
import {
  closeQaDraft,
  endQaUnfinishedGame,
  latestTerminalJob,
  requireChatAvailable,
  requireQaChatIdentity,
  resolveOpenTask,
  resolveTerminalChat,
} from '../../qa-chat-access.js';
import {
  chatWorkSnapshot,
  isQuestionStored,
  qaChatGameOwner,
  talkWorkSnapshot,
  withChatAuditLocks,
} from '../../qa-chat-audit.js';
import { chatE2e, PROXY_LIMIT_MS } from '../../qa-chat-e2e.js';
import type { ChatTarget } from '../../qa-chat-surfaces.js';
import { CheckUnavailable } from '../../qa-executor-access.js';
import { isPublicAppOrigin, publicQaOrigins } from '../../qa-origin.js';
import { withWebkit } from '../../qa.js';
import { readEnvFile } from '../publish/index.js';

const HELP = 'gm help qa chat-e2e';
const SESSION_KEYS = [
  'OGM_QA_EMAIL',
  'OGM_QA_GAME_ID',
  'OGM_QA_SESSION_COOKIE_NAME',
  'OGM_QA_SESSION_COOKIE',
  'OGM_QA_SESSION_EXPIRES',
];
type ChatSelection =
  ChatTarget | { surface: 'ticket'; gameId: string; terminalJobId: string } | { surface: 'ticket'; openJobId: string };
const JOB = /^(?:latest|j_[A-Za-z0-9_-]+)$/u;

function targetFrom(args: string[], flags: Record<string, unknown>): ChatSelection {
  const [surface] = args;
  if (
    args.length !== 1 ||
    (surface !== 'editor' &&
      surface !== 'game' &&
      surface !== 'executor' &&
      surface !== 'new-game' &&
      surface !== 'ticket')
  )
    throw new UsageError('choose one surface: editor, game, executor, new-game or ticket', HELP);
  // The other chats answer after the send returns, so no proxy limit applies to them.
  if (flags['slow-reply'] && (flags.voice || (surface !== 'editor' && surface !== 'game')))
    throw new UsageError('--slow-reply is only for typed editor or game chat', HELP);
  const terminalJobId = flags['terminal-job'];
  const openJobId = flags['open-job'];
  if (flags.voice && surface !== 'editor' && surface !== 'game' && terminalJobId === undefined)
    throw new UsageError('--voice requires the editor, the game or --terminal-job', HELP);
  if ((terminalJobId !== undefined || openJobId !== undefined) && surface !== 'ticket')
    throw new UsageError('--terminal-job and --open-job are only for ticket chat', HELP);
  if (surface === 'executor' || surface === 'new-game') return { surface };
  if (openJobId !== undefined) {
    const others = [terminalJobId, flags.ticket, flags.game];
    if (typeof openJobId !== 'string' || !JOB.test(openJobId) || others.some((flag) => flag !== undefined))
      throw new UsageError('use --open-job <job id|latest> without --game, --ticket or --terminal-job', HELP);
    return { surface: 'ticket', openJobId };
  }
  const gameId = flags.game;
  if (typeof gameId !== 'string' || !gameId.trim()) throw new UsageError('--game is required', HELP);
  if (surface === 'editor' || surface === 'game') return { surface, gameId };
  if (terminalJobId !== undefined) {
    if (typeof terminalJobId !== 'string' || !JOB.test(terminalJobId) || flags.ticket !== undefined)
      throw new UsageError('use --terminal-job <job id|latest> without --ticket', HELP);
    return { surface, gameId, terminalJobId };
  }
  const ticket = flags.ticket;
  if (typeof ticket !== 'string' || !/^[1-9]\d*$/u.test(ticket))
    throw new UsageError('--ticket must be an existing positive issue number', HELP);
  return { surface, gameId, ticket };
}

async function availableTarget(
  selected: ChatSelection,
  origin: string,
  ownerId: string,
  qa: Record<string, string | undefined>,
  request: typeof fetch,
): Promise<ChatTarget> {
  let target: ChatTarget;
  if ('terminalJobId' in selected) {
    const { gameId, terminalJobId } = selected;
    const jobId =
      terminalJobId === 'latest' ? await latestTerminalJob(origin, gameId, ownerId, qa, request) : terminalJobId;
    target = await resolveTerminalChat(origin, gameId, jobId, ownerId, qa, request);
  } else if ('openJobId' in selected) target = await resolveOpenTask(origin, selected.openJobId, ownerId, qa, request);
  else target = selected;
  await requireChatAvailable(origin, target, qa, request);
  return target;
}

/**
 * Talk has no game yet, an unfinished task may be in any of the QA maker's games and the Executor serves every game;
 * the other chats belong to the QA game.
 */
async function workSnapshot(target: ChatTarget, db: string, repos: string[], gameId: string, ownerId: string) {
  if (target.surface === 'new-game' || 'openJob' in target) return talkWorkSnapshot(db, ownerId);
  return chatWorkSnapshot(db, repos, target.surface === 'executor' ? undefined : gameId);
}

/** Cuts the send like the public app's proxy, once the API has the question. */
const slowReply = (db: string) => ({
  proxyLimitMs: PROXY_LIMIT_MS,
  stored: (question: string) => isQuestionStored(db, question),
});

const request: typeof fetch = (input, init) => fetch(input, { ...init, redirect: 'error' });

export const command: GmCommand = {
  name: 'qa chat-e2e',
  summary: 'check a real preview chat reply, reload and absence of new work as the QA account',
  usage:
    'editor|game|executor|new-game|ticket --sha <deployed sha> [--game <id>] [--ticket <number> | --terminal-job <id|latest> | --open-job <id|latest>] [--voice | --slow-reply] [--out <dir>]',
  example: 'qa chat-e2e editor --sha <deployed sha> --game <qa game id>',
  flags: {
    sha: { type: 'string', help: 'the 40-character SHA served by the preview' },
    game: { type: 'string', help: 'editable QA game ID (with a published build for game chat)' },
    ticket: { type: 'string', help: 'existing worker-backed QA issue number for ticket chat' },
    'terminal-job': {
      type: 'string',
      help: 'existing done, failed or cancelled QA job, or latest for the newest one; opens its Activity card',
    },
    'open-job': {
      type: 'string',
      help: 'unfinished job of the QA maker in any of its games, or latest for the newest one; opens its Activity card',
    },
    voice: { type: 'boolean', help: 'check a spoken question and completed reply playback in a private game chat' },
    'slow-reply': {
      type: 'boolean',
      help: "cut the send at 26 s like the public app's proxy; the reply must still come",
    },
    out: { type: 'string', help: 'private evidence directory (default: assets-local/review/app/chat-e2e/<sha>/<run>)' },
  },
  async run(ctx, args, flags) {
    const selected = targetFrom(args, flags);
    const sha = flags.sha;
    if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/u.test(sha))
      throw new UsageError('--sha must be a full deployed SHA', HELP);

    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    const qa = readEnvFile(join(envDir, 'qa-chat.env'));
    const session = readEnvFile(join(envDir, 'qa.env'));
    const done = (code: number) => {
      ctx.out(`exit=${code} qa-chat-e2e-${selected.surface}`);
      return code;
    };
    const { OGM_QA_CHAT_ORIGIN: configuredOrigin, OGM_QA_CHAT_DB: db, OGM_QA_CHAT_REPOS: tracker } = qa;
    const { OGM_QA_SESSION_COOKIE_NAME: name, OGM_QA_SESSION_COOKIE: value } = qa;
    const gameId = qa.OGM_QA_GAME_ID;
    if (!configuredOrigin || !db || !tracker || !name || !value || !gameId) {
      ctx.err('qa chat-e2e: run ops/bin/ogm-qa-session and ops/bin/ogm-qa-chat-session');
      return done(EXIT.failed);
    }
    if (SESSION_KEYS.some((key) => !qa[key] || qa[key] !== session[key])) {
      ctx.err('qa chat-e2e: refresh qa-chat.env from the current QA session');
      return done(EXIT.failed);
    }
    if ('gameId' in selected && selected.gameId !== gameId) {
      ctx.err('qa chat-e2e: only the dedicated QA game is allowed');
      return done(EXIT.failed);
    }
    if (!isAbsolute(db)) {
      ctx.err('qa chat-e2e: OGM_QA_CHAT_DB must be an absolute path');
      return done(EXIT.failed);
    }
    if (qa.OGM_QA_SESSION_EXPIRES && !(Date.parse(qa.OGM_QA_SESSION_EXPIRES) > Date.now())) {
      ctx.err('qa chat-e2e: the QA session has expired');
      return done(EXIT.failed);
    }
    const repos = tracker.trim().split(/\s+/u);
    if (repos.some((repo) => !/^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/iu.test(repo))) {
      ctx.err('qa chat-e2e: OGM_QA_CHAT_REPOS must contain space-separated owner/repo names');
      return done(EXIT.failed);
    }
    const out = resolve(
      ctx.cwd,
      (flags.out as string | undefined) ?? join('assets-local/review/app/chat-e2e', sha, randomUUID()),
    );
    try {
      const url = new URL(configuredOrigin);
      if (url.protocol !== 'https:' || url.origin !== configuredOrigin)
        throw new Error('OGM_QA_CHAT_ORIGIN must be an HTTPS origin');
      const env = { ...ctx.env, OGM_ENV_DIR: envDir };
      const publicOrigins = publicQaOrigins(env);
      if (isPublicAppOrigin(url.origin, publicOrigins)) throw new Error('a private preview is required');
      const origin = qaAppOrigin(env, configuredOrigin);
      await requireCatalogueDeployment(origin, sha, request);
      const ownerId = qaChatGameOwner(db, gameId);
      await requireQaChatIdentity(origin, ownerId, qa, request);
      await availableTarget(selected, origin, ownerId, qa, request);
      const { encodeMp4, hasFfmpeg } = await import('@ogm/gm-verify');
      if (!hasFfmpeg()) throw new Error('ffmpeg is required to record the chat check');
      const check = async () => {
        await requireCatalogueDeployment(origin, sha, request);
        // Other QA checks add and remove tasks, so the newest one is settled only while they are locked out.
        const target = await availableTarget(selected, origin, ownerId, qa, request);
        if (target.surface === 'new-game') await endQaUnfinishedGame(origin, ownerId, qa, request);
        return withWebkit(ctx, (browser) =>
          chatE2e(browser, {
            origin,
            sha,
            target,
            voice: Boolean(flags.voice),
            cookie: { name, value },
            out,
            publicOrigins,
            ...(flags['slow-reply'] ? slowReply(db) : {}),
            closeDraft: (draftId) => closeQaDraft(origin, draftId, qa, request),
            snapshot: () => workSnapshot(target, db, repos, gameId, ownerId),
            checkDeployment: () => requireCatalogueDeployment(origin, sha, request),
            encode: encodeMp4,
          }),
        );
      };
      const result = await withChatAuditLocks(
        envDir,
        Number(ctx.env?.OGM_QA_LOCK_WAIT_MS) || 10 * 60_000,
        check,
        selected.surface === 'new-game' ? ['qa-new-game-e2e-lock'] : [],
      );
      if (ctx.json) printJson(ctx, result);
      else {
        for (const failure of result.failures) ctx.err(`qa chat-e2e: ${failure}`);
        if (result.ok) ctx.out(`reply in ${result.replyMs} ms; history reloaded; 0 new jobs and tickets`);
        ctx.out(`evidence ${out}`);
      }
      return done(result.ok ? EXIT.ok : EXIT.failed);
    } catch (error) {
      const message = error instanceof Error ? error.message.split('\n')[0]! : 'chat check failed';
      ctx.err(`qa chat-e2e: ${message.replaceAll(value, '<redacted>')}`);
      return done(error instanceof CheckUnavailable ? EXIT.timeout : EXIT.failed);
    }
  },
};
