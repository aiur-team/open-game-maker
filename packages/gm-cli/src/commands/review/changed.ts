import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { gameDir, workspaceRoot } from '../../outbox.js';
import { previewGame } from '../../preview-game.js';

export const command: GmCommand = {
  name: 'review changed',
  summary: 'record that clear review notes were applied',
  usage: '<ticket> <round-id> <commit-sha> <pr-number>',
  flags: {},
  async run(ctx, args) {
    const [ticket, roundId, sha, prNumber] = args;
    if (
      args.length !== 4 ||
      !ticket ||
      !/^[1-9]\d{0,15}$/u.test(ticket) ||
      !roundId ||
      !/^(?:preview-)?[0-9a-f-]{36}$/u.test(roundId) ||
      !sha ||
      !/^[0-9a-f]{40}$/u.test(sha) ||
      !prNumber ||
      !/^[1-9]\d{0,9}$/u.test(prNumber)
    )
      throw new UsageError('provide ticket, round ID, commit SHA and PR number', 'gm help review changed');
    const root = workspaceRoot(ctx.cwd);
    const context = join(root, '.gm', 'context', 'preview.json');
    const credential = existsSync(context) ? (JSON.parse(readFileSync(context, 'utf8')) as { token?: unknown }) : null;
    if (typeof credential?.token !== 'string' || !credential.token)
      throw new CommandError('ticket-scoped preview credential is missing');
    const game = gameDir(ctx.cwd, root);
    const directory = join(root, '.gm', 'preview');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const id = randomUUID();
    const request = join(directory, `${id}.json`);
    const response = join(directory, `${id}.response`);
    try {
      writeFileSync(
        `${request}.tmp`,
        JSON.stringify({
          state: 'pending',
          kind: 'review-changed',
          token: credential.token,
          ticket,
          slug: previewGame(root, game, credential.token),
          sha,
          branch: 'main',
          submission: { id: roundId, prNumber: Number(prNumber) },
        }),
        { mode: 0o600, flag: 'wx' },
      );
      renameSync(`${request}.tmp`, request);
      const deadline = Date.now() + 300_000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        let result: { state?: string; error?: string };
        try {
          result = JSON.parse(readFileSync(response, 'utf8')) as typeof result;
        } catch {
          continue;
        }
        if (result.state === 'failed') throw new CommandError(result.error || 'review completion refused');
        if (result.state === 'done') {
          ctx.out('changed per notes');
          return EXIT.ok;
        }
      }
      throw new CommandError('review completion timed out waiting for the host relay');
    } finally {
      rmSync(`${request}.tmp`, { force: true });
      rmSync(request, { force: true });
      rmSync(response, { force: true });
    }
  },
};
