import { dirname, join } from 'node:path';

import {
  CHANGE_REFUSED,
  gameChangesPath,
  MAIN_MOVED,
  MAX_CHANGE_FILES,
  MAX_CHANGE_REQUEST_BYTES,
  OWN_COPY_FIRST,
  type ChangedFile,
  type MainMoved,
  type OwnCopyFirst,
  type SourceChangeRequest,
  type SourceChangeResponse,
  type SourceChangeState,
} from '@ogm/contracts/source-change';

import { errorOf, userRequest, type Answer } from '../account/client.js';
import { plain } from '../account/sign-in.js';
import { gameId, good, lines } from '../account/tickets.js';
import { CommandError, EXIT, UsageError, type GmContext } from '../command.js';
import { RequestUncertain } from '../publish-request.js';
import {
  contentsOf,
  copyAt,
  differences,
  keepWork,
  onSource,
  requireMerged,
  saveState,
  WORK,
  type Copy,
} from './copy.js';
import { requireSameApp } from './open.js';

/** The app checks the whole change before it answers. */
const SUBMIT_MS = 290_000;
const STATE_MS = 60_000;

function requireCopy(ctx: GmContext): Copy {
  const copy = copyAt(ctx, ctx.cwd);
  if (!copy)
    throw new UsageError('this folder holds no game that gm opened', 'gm game open <game>, and work in its folder');
  requireSameApp(ctx, copy);
  return copy;
}

function changedFiles(ctx: GmContext, copy: Copy): ChangedFile[] {
  requireMerged(copy);
  if (!onSource(copy))
    throw new UsageError(
      'your work here is not on the source that was opened last',
      'gm game open, which puts it there',
    );
  const found = differences(ctx, copy);
  if (found.length === 0) throw new UsageError('nothing changed since the source was opened', 'git status');
  if (found.length > MAX_CHANGE_FILES)
    throw new UsageError(
      `the change has ${found.length} files, and one may have ${MAX_CHANGE_FILES}`,
      'hand it in as several, and put what is not part of the game in .gitignore',
    );
  const written = found.filter(({ removed }) => !removed);
  for (const { path, mode } of written)
    if (mode !== '100644' && mode !== '100755')
      throw new UsageError(
        `${plain(path)} is ${mode === '160000' ? 'a git repository of its own' : 'a symbolic link'}, which cannot be handed in`,
        'put plain files there',
      );
  const contents = contentsOf(
    copy,
    written.map(({ sha }) => sha),
  );
  return [
    ...found.filter(({ removed }) => removed).map(({ path }) => ({ path, removed: true as const })),
    ...written.map(({ path, mode }, at) => ({
      path,
      content: contents[at]!.toString('base64'),
      mode: mode as '100644' | '100755',
    })),
  ];
}

const readState = (ctx: GmContext, game: string, change: number) =>
  userRequest(ctx, gameChangesPath(game, change), { timeoutMs: STATE_MS });

/** The change this copy handed in before, while it is open: handing in again replaces it. */
async function openChange(ctx: GmContext, copy: Copy): Promise<number | undefined> {
  if (copy.change === undefined) return undefined;
  const answer = await readState(ctx, copy.gameId, copy.change);
  if (errorOf(answer) === 'change_not_found') return undefined;
  return good<SourceChangeState>(answer).state === 'open' ? copy.change : undefined;
}

type Reason = { code: string; path?: string; detail: string };

const quoted = (word: string) => `'${plain(word).replaceAll("'", "'\\''")}'`;

/** Somebody else's game: the work goes into the maker's own copy, and from there to the original as an offer. */
function toOwnCopy(ctx: GmContext, copy: Copy, title: string, answer: Answer): number | undefined {
  if (errorOf(answer) !== OWN_COPY_FIRST) return undefined;
  const { slug, title: name } = (answer.body as { details: OwnCopyFirst }).details.copy;
  keepWork(ctx, copy, title);
  const folder = join(dirname(copy.root), `${slug}-copy`);
  const commands = [
    `gm game open ${quoted(slug)} --dir ${quoted(folder)}`,
    `cd ${quoted(folder)}`,
    `git fetch ${quoted(copy.root)} ${WORK}`,
    'git cherry-pick --no-commit FETCH_HEAD',
  ];
  if (ctx.json) ctx.out(JSON.stringify({ ...(answer.body as object), commands }));
  else {
    ctx.err(`not handed in: this game is somebody else’s, so your change goes into your own copy, ${plain(name)}`);
    ctx.err('your work stays here; to put it into the copy too:');
    commands.forEach((command) => ctx.err(`  ${command}`));
    ctx.err('there, put together what git marks, test it and run gm change submit');
    ctx.err('once that change is merged, offer it to the original on the copy’s Forks page');
  }
  return EXIT.failed;
}

/** Says why the app did not take the change. Undefined for an answer that is no refusal of the change itself. */
function refusal(ctx: GmContext, answer: Answer): number | undefined {
  const { details } = (answer.body ?? {}) as { details?: Partial<MainMoved> & { reasons?: Reason[] } };
  const error = errorOf(answer);
  if (error !== MAIN_MOVED && error !== CHANGE_REFUSED) return undefined;
  if (ctx.json) ctx.out(JSON.stringify(answer.body));
  else if (error === MAIN_MOVED) {
    ctx.err('not handed in: main moved since you opened the source. Changed there:');
    list(ctx, details?.changed ?? []).forEach((line) => ctx.err(line));
    ctx.err('Try: gm game open, which puts your work on main as it is now; test it and hand it in again');
  } else {
    ctx.err('not handed in; the checks refused it:');
    for (const { path, detail } of details?.reasons ?? [])
      lines(`${path ? `${path}: ` : ''}${detail}`).forEach((line) => ctx.err(`  ${line}`));
  }
  return EXIT.failed;
}

const list = (ctx: GmContext, paths: string[]) => [
  ...paths.slice(0, ctx.limit).map((path) => `  ${plain(path)}`),
  ...(paths.length > ctx.limit ? [`  +${paths.length - ctx.limit} more`] : []),
];

/** `gm change submit`: what the folder changes in the source goes to the app, which makes a pull request of it. */
export async function submitChange(ctx: GmContext, args: string[], flags: Record<string, unknown>): Promise<number> {
  const { title, description = '', ticket } = flags as { title?: string; description?: string; ticket?: number };
  if (args.length > 0 || !title?.trim())
    throw new UsageError('gm change submit needs --title "<what changed>"', 'gm help change submit');
  const copy = requireCopy(ctx);
  const files = changedFiles(ctx, copy);
  const change = (flags.change as number | undefined) ?? (await openChange(ctx, copy));
  const body: SourceChangeRequest = {
    base: copy.commit,
    title,
    description,
    ...(ticket === undefined ? {} : { ticket }),
    ...(change === undefined ? {} : { change }),
    files,
  };
  if (Buffer.byteLength(JSON.stringify(body)) > MAX_CHANGE_REQUEST_BYTES)
    throw new UsageError('the change is larger than the app takes at once (about 36 MB)', 'hand it in as several');
  const answer = await userRequest(ctx, gameChangesPath(copy.gameId), { body, timeoutMs: SUBMIT_MS }).catch(
    (error: unknown) => {
      if (!(error instanceof RequestUncertain)) throw error;
      throw new CommandError(`${error.message}; run the same command again: a change that arrived is not made twice`);
    },
  );
  const refused = refusal(ctx, answer) ?? toOwnCopy(ctx, copy, title, answer);
  if (refused !== undefined) return refused;
  const made = good<SourceChangeResponse>(answer);
  saveState(copy, { ...copy, change: made.change });
  ctx.emit('change.submit', { files: files.length, replaced: change !== undefined });
  if (ctx.json) ctx.out(JSON.stringify(made));
  else {
    const count = `${files.length} file${files.length === 1 ? '' : 's'}`;
    ctx.out(
      `${change === undefined ? 'handed in' : 'replaced'} change ${made.change} for ticket #${made.ticket}: ${count}`,
    );
    ctx.out('it is a pull request of the game now and reaches no player before it is merged and released');
    ctx.out('next: gm change status');
  }
  return EXIT.ok;
}

function exitOf({ state, checks, moved }: SourceChangeState): number {
  if (state === 'merged') return EXIT.ok;
  if (state === 'closed') return EXIT.moot;
  if (moved || checks.some((check) => check.state === 'failed')) return EXIT.failed;
  return checks.some((check) => check.state === 'waiting') ? EXIT.timeout : EXIT.ok;
}

/** `gm change status`: where a change stands, by default the last one of this folder. */
export async function changeStatus(ctx: GmContext, args: string[], flags: Record<string, unknown>): Promise<number> {
  const named = args[0] === undefined ? undefined : Number(args[0].replace(/^#/u, ''));
  if (args.length > 1 || (named !== undefined && (!Number.isSafeInteger(named) || named < 1)))
    throw new UsageError('gm change status takes the number of a change', 'gm help change status');
  const copy = typeof flags.game === 'string' ? undefined : requireCopy(ctx);
  const change = named ?? copy?.change;
  if (change === undefined) throw new UsageError('no change was handed in from here', 'gm change status <change>');
  const game = copy?.gameId ?? (await gameId(ctx, flags.game as string));
  const state = good<SourceChangeState>(await readState(ctx, game, change));
  if (ctx.json) ctx.out(JSON.stringify(state));
  else {
    ctx.out(`change ${change}: ${state.state}  ${plain(state.title)}`);
    for (const { name, state: result, detail } of state.checks) {
      ctx.out(`  ${result.padEnd(7)}  ${plain(name)}`);
      if (detail) lines(detail).forEach((line) => ctx.out(`    ${line}`));
    }
    if (state.moved) {
      ctx.out('main moved since; changed there:');
      list(ctx, state.moved.changed).forEach((line) => ctx.out(line));
      ctx.out('next: gm game open in the folder of the game, then gm change submit again');
    }
  }
  return exitOf(state);
}
