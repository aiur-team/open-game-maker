import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

import { EXIT, qaAppOrigin, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { catalogueDeploymentSha, requireCatalogueDeployment } from '../../qa-catalogue-check.js';
import { chatWorkSnapshot } from '../../qa-chat-audit.js';
import { chatE2e } from '../../qa-chat-e2e.js';
import type { ChatTarget } from '../../qa-chat-surfaces.js';
import { isPublicAppOrigin, publicQaOrigins } from '../../qa-origin.js';
import { withWebkit } from '../../qa.js';
import { readEnvFile } from '../publish/index.js';

const HELP = 'gm help qa chat-e2e';

function targetFrom(args: string[], flags: Record<string, unknown>): ChatTarget {
  const [surface] = args;
  if (args.length !== 1 || (surface !== 'editor' && surface !== 'executor' && surface !== 'ticket'))
    throw new UsageError('choose one surface: editor, executor or ticket', HELP);
  if (surface === 'executor') return { surface };
  const gameId = flags.game;
  if (typeof gameId !== 'string' || !gameId.trim()) throw new UsageError('--game is required', HELP);
  if (surface === 'editor') return { surface, gameId };
  const ticket = flags.ticket;
  if (typeof ticket !== 'string' || !/^[1-9]\d*$/u.test(ticket))
    throw new UsageError('--ticket must be an existing positive issue number', HELP);
  return { surface, gameId, ticket };
}

export const command: GmCommand = {
  name: 'qa chat-e2e',
  summary: 'check a real preview chat reply, reload and absence of new work on an isolated QA instance',
  usage: 'editor|executor|ticket --sha <deployed sha> [--game <id>] [--ticket <number>] [--out <dir>]',
  example: 'qa chat-e2e editor --sha <deployed sha> --game <qa game id>',
  flags: {
    sha: { type: 'string', help: 'the 40-character SHA served by the preview' },
    game: { type: 'string', help: 'editable QA game ID for editor or ticket chat' },
    ticket: { type: 'string', help: 'existing worker-backed QA issue number for ticket chat' },
    out: { type: 'string', help: 'private evidence directory (default: assets-local/review/app/chat-e2e/<sha>/<run>)' },
  },
  async run(ctx, args, flags) {
    const target = targetFrom(args, flags);
    const sha = flags.sha;
    if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/u.test(sha))
      throw new UsageError('--sha must be a full deployed SHA', HELP);

    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    const qa = readEnvFile(join(envDir, 'qa-chat.env'));
    const done = (code: number) => {
      ctx.out(`exit=${code} qa-chat-e2e-${target.surface}`);
      return code;
    };
    const { OGM_QA_CHAT_ORIGIN: configuredOrigin, OGM_QA_CHAT_DB: db, OGM_QA_CHAT_REPOS: tracker } = qa;
    const { OGM_QA_SESSION_COOKIE_NAME: name, OGM_QA_SESSION_COOKIE: value } = qa;
    if (!configuredOrigin || !db || !tracker || !name || !value) {
      ctx.err('qa chat-e2e: configure the isolated preview, database, trackers and session in qa-chat.env');
      return done(EXIT.failed);
    }
    if (!isAbsolute(db)) {
      ctx.err('qa chat-e2e: OGM_QA_CHAT_DB must be an absolute path');
      return done(EXIT.failed);
    }
    if (qa.OGM_QA_SESSION_EXPIRES && !(Date.parse(qa.OGM_QA_SESSION_EXPIRES) > Date.now())) {
      ctx.err('qa chat-e2e: the isolated QA session has expired');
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
      if (!['https:', 'http:'].includes(url.protocol) || url.origin !== configuredOrigin)
        throw new Error('OGM_QA_CHAT_ORIGIN must be an HTTP(S) origin');
      const env = { ...ctx.env, OGM_ENV_DIR: envDir };
      const publicOrigins = publicQaOrigins(env);
      if (isPublicAppOrigin(url.origin, publicOrigins)) throw new Error('a private preview is required');
      const origin = qaAppOrigin(env, configuredOrigin);
      const request: typeof fetch = (input, init) => fetch(input, { ...init, redirect: 'error' });
      const deployed = await catalogueDeploymentSha(origin, request);
      if (deployed !== sha) throw new Error(`preview serves ${deployed}, expected ${sha}`);
      const { encodeMp4, hasFfmpeg } = await import('@ogm/gm-verify');
      if (!hasFfmpeg()) throw new Error('ffmpeg is required to record the chat check');
      const result = await withWebkit(ctx, (browser) =>
        chatE2e(browser, {
          origin,
          sha,
          target,
          cookie: { name, value },
          out,
          publicOrigins,
          snapshot: () => chatWorkSnapshot(db, repos),
          checkDeployment: () => requireCatalogueDeployment(origin, sha, request),
          encode: encodeMp4,
        }),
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
      return done(EXIT.failed);
    }
  },
};
