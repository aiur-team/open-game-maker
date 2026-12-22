import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

import { EXIT, qaAppOrigin, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { requireCatalogueDeployment } from '../../qa-catalogue-check.js';
import { requireChatAvailable, requireQaChatIdentity, resolveTerminalChat } from '../../qa-chat-access.js';
import { chatWorkSnapshot, qaChatGameOwner, withChatAuditLocks } from '../../qa-chat-audit.js';
import { chatE2e } from '../../qa-chat-e2e.js';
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
type ChatSelection = ChatTarget | { surface: 'ticket'; gameId: string; terminalJobId: string };

function targetFrom(args: string[], flags: Record<string, unknown>): ChatSelection {
  const [surface] = args;
  if (
    args.length !== 1 ||
    (surface !== 'editor' && surface !== 'game' && surface !== 'executor' && surface !== 'ticket')
  )
    throw new UsageError('choose one surface: editor, game, executor or ticket', HELP);
  const terminalJobId = flags['terminal-job'];
  if (flags.voice && surface !== 'editor' && surface !== 'game' && terminalJobId === undefined)
    throw new UsageError('--voice requires the editor, the game or --terminal-job', HELP);
  if (terminalJobId !== undefined && surface !== 'ticket')
    throw new UsageError('--terminal-job is only for ticket chat', HELP);
  if (surface === 'executor') return { surface };
  const gameId = flags.game;
  if (typeof gameId !== 'string' || !gameId.trim()) throw new UsageError('--game is required', HELP);
  if (surface === 'editor' || surface === 'game') return { surface, gameId };
  if (terminalJobId !== undefined) {
    if (typeof terminalJobId !== 'string' || !/^j_[A-Za-z0-9_-]+$/u.test(terminalJobId) || flags.ticket !== undefined)
      throw new UsageError('use --terminal-job <job id> without --ticket', HELP);
    return { surface, gameId, terminalJobId };
  }
  const ticket = flags.ticket;
  if (typeof ticket !== 'string' || !/^[1-9]\d*$/u.test(ticket))
    throw new UsageError('--ticket must be an existing positive issue number', HELP);
  return { surface, gameId, ticket };
}

export const command: GmCommand = {
  name: 'qa chat-e2e',
  summary: 'check a real preview chat reply, reload and absence of new work as the QA account',
  usage:
    'editor|game|executor|ticket --sha <deployed sha> [--game <id>] [--ticket <number> | --terminal-job <id>] [--voice] [--out <dir>]',
  example: 'qa chat-e2e editor --sha <deployed sha> --game <qa game id>',
  flags: {
    sha: { type: 'string', help: 'the 40-character SHA served by the preview' },
    game: { type: 'string', help: 'editable QA game ID (with a published build for game chat)' },
    ticket: { type: 'string', help: 'existing worker-backed QA issue number for ticket chat' },
    'terminal-job': { type: 'string', help: 'existing done, failed or cancelled QA job; opens its Activity card' },
    voice: { type: 'boolean', help: 'check a spoken question and completed reply playback in a private game chat' },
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
    if (selected.surface !== 'executor' && selected.gameId !== gameId) {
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
      const request: typeof fetch = (input, init) => fetch(input, { ...init, redirect: 'error' });
      await requireCatalogueDeployment(origin, sha, request);
      const ownerId = qaChatGameOwner(db, gameId);
      await requireQaChatIdentity(origin, ownerId, qa, request);
      const target =
        'terminalJobId' in selected
          ? await resolveTerminalChat(origin, gameId, selected.terminalJobId, ownerId, qa, request)
          : selected;
      await requireChatAvailable(origin, target, qa, request);
      const { encodeMp4, hasFfmpeg } = await import('@ogm/gm-verify');
      if (!hasFfmpeg()) throw new Error('ffmpeg is required to record the chat check');
      const result = await withChatAuditLocks(envDir, Number(ctx.env?.OGM_QA_LOCK_WAIT_MS) || 10 * 60_000, async () => {
        await requireCatalogueDeployment(origin, sha, request);
        return withWebkit(ctx, (browser) =>
          chatE2e(browser, {
            origin,
            sha,
            target,
            voice: Boolean(flags.voice),
            cookie: { name, value },
            out,
            publicOrigins,
            snapshot: () => chatWorkSnapshot(db, repos, target.surface === 'executor' ? undefined : gameId),
            checkDeployment: () => requireCatalogueDeployment(origin, sha, request),
            encode: encodeMp4,
          }),
        );
      });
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
