import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { qaAppCookie } from './qa-app-routes.js';
import { gameSide, recordGameMessages, type Locator, type Page } from './qa-editor-game.js';
import { editorWriteGuard, type SavedChange } from './qa-editor-guard.js';
import { rowLine, same, type EditorRow, type EditorSize } from './qa-editor-plan.js';

type Browser = NonNullable<ReturnType<ReturnType<Page['context']>['browser']>>;
type Context = ReturnType<Page['context']>;

export type EditorTarget = {
  browser: Browser;
  origin: string;
  gameId: string;
  cookie: { name: string; value: string };
  out: string;
  /** The one chat message to send for real. Without it nothing is sent. */
  prompt?: string;
  waitMs: number;
  log(line: string): void;
};

/** A step that this game or this version of the editor has no part for. It is reported and never counts as passed. */
export class NotCovered extends Error {}

export const SAVE_MS = 20_000;
/** A 3D game on a busy machine can keep its page from answering a press for many seconds. */
export const PRESS_MS = 30_000;

/** A browser's own error in one line: what it waited for matters, its call log does not. */
export function plainReason(error: unknown): string {
  const text = stripVTControlCharacters(String(error instanceof Error ? error.message : error));
  const [first = '', ...rest] = text.split('\n');
  const waited = /^(?:locator|page)\.\w+: Timeout/u.test(first) && /waiting for (.+)/u.exec(rest.join('\n'))?.[1];
  if (!waited) return first;
  const log = rest.join('\n');
  const why = /element is (not \w+)|(intercepts pointer events)/u.exec(log);
  const found = log.includes('locator resolved to')
    ? 'it is there, but the page did not react in time'
    : 'it did not show up in time';
  return `could not use ${waited.trim()}: ${why ? (why[1] ?? 'something lies over it') : found}`;
}

/** A browser busy with a 3D game can refuse a picture and give one a moment later. That says nothing about the editor. */
export async function picture(
  page: Pick<Page, 'screenshot' | 'waitForTimeout'>,
  options: Parameters<Page['screenshot']>[0] = {},
): Promise<Buffer> {
  for (let left = 5; left > 0; left -= 1) {
    const taken = await page.screenshot({ timeout: 30_000, ...options }).catch(() => undefined);
    if (taken) return taken;
    await page.waitForTimeout(2_000);
  }
  throw new NotCovered('the browser could not take a picture');
}

/** Asks until there is an answer. The last reason it was not there yet is the failure. */
export async function until<T>(
  what: string,
  ms: number,
  ask: () => Promise<T | string | undefined | false>,
): Promise<T> {
  const end = Date.now() + ms;
  let why = '';
  for (;;) {
    const answer = await ask();
    if (typeof answer === 'string') why = answer;
    else if (answer !== undefined && answer !== false) return answer;
    if (Date.now() > end) throw new Error(`${what} within ${Math.round(ms / 1000)} s${why ? `: ${why}` : ''}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** One screen size: a browser with the test account, the open editor, and what the check has changed so far. */
export async function editorRun(target: EditorTarget, size: EditorSize) {
  const { origin, gameId, out } = target;
  const context = await target.browser.newContext({
    viewport: { width: size.width, height: size.height },
    hasTouch: size.touch,
    isMobile: size.touch,
    serviceWorkers: 'block',
  });
  await context.addCookies([qaAppCookie(origin, target.cookie.name, target.cookie.value)]);
  await context.addInitScript(recordGameMessages);
  const guard = editorWriteGuard(origin, gameId, target.prompt);
  const saves = watchSaves(context, gameId);
  await context.route('**/*', async (route) => {
    const request = route.request();
    let body: unknown;
    try {
      body = request.postDataJSON();
    } catch {
      /* Not JSON: the guard goes by the address. */
    }
    if (guard.allow(request.method(), new URL(request.url()), body)) await route.fallback();
    else await route.abort('blockedbyclient');
  });
  const page = await context.newPage();
  const rows: EditorRow[] = [];
  let shots = 0;
  const run = {
    ...target,
    size,
    context,
    page,
    guard,
    saves,
    rows,
    /** The check's own map scene, while there is one. */
    draft: {} as { scene?: string; known?: boolean },
    board: page.locator('.ogm-board.ev'),
    panel: page.locator('[data-editor-nav="bottom"], [data-editor-nav="right"]'),
    game: gameSide(page, gameId),
    api: designApi(target),
    async shot(name: string): Promise<string> {
      const file = `${size.id}-${String((shots += 1)).padStart(2, '0')}-${name.toLowerCase().replace(/[^a-z0-9]+/gu, '-')}.png`;
      writeFileSync(join(out, file), await run.picture());
      return file;
    },
    picture: () => picture(page),
    add(row: Omit<EditorRow, 'size'>) {
      const full = { size: size.id, ...row };
      rows.push(full);
      target.log(rowLine(full));
    },
    /** Runs one step and always writes down how it ended. The answer is `undefined` when it did not pass. */
    async step<T>(place: string, step: string, act: () => Promise<T>, shot = true): Promise<T | undefined> {
      const take = async (always = shot) =>
        always ? [await run.shot(`${place} ${step}`).catch(() => 'no screenshot')] : [];
      const refused = guard.unknown.size;
      try {
        const answer = await act();
        run.add({ place, step, status: 'passed', shots: await take() });
        return answer;
      } catch (error) {
        const stopped = [...guard.unknown].slice(refused).join(', ');
        const why = `${plainReason(error)}${stopped ? `; the check itself stopped ${stopped}` : ''}`;
        const reason = why.replaceAll(target.cookie.value, '<redacted>');
        run.add({
          place,
          step,
          status: error instanceof NotCovered ? 'not covered' : 'failed',
          reason,
          shots: await take(true),
        });
        return undefined;
      }
    },
  };
  return run;
}
export type EditorRun = Awaited<ReturnType<typeof editorRun>>;

/** Every design save of the page, with the server's answer: what to look for in the game, and what to take back. */
function watchSaves(context: Context, gameId: string): SavedChange[] {
  const saves: SavedChange[] = [];
  const path = `/api/v1/games/${gameId}/branches/main/transactions`;
  const byRequest = new Map<unknown, SavedChange>();
  context.on('request', (request) => {
    if (request.method() !== 'POST' || new URL(request.url()).pathname !== path) return;
    const save = request.postDataJSON() as SavedChange;
    byRequest.set(request, save);
    saves.push(save);
  });
  context.on('requestfailed', (request) => {
    const save = byRequest.get(request);
    if (save) save.status = 0;
  });
  context.on('response', async (response) => {
    const save = byRequest.get(response.request());
    if (!save) return;
    const body = (await response.json().catch(() => ({}))) as Partial<SavedChange>;
    Object.assign(save, { rev: body.rev, inverseCommands: body.inverseCommands, status: response.status() });
  });
  return saves;
}

/** The server's own account of the game, past the page and its caches. It also answers after the browser is gone. */
function designApi({ origin, gameId, cookie }: EditorTarget) {
  const game = `${origin}/api/v1/games/${encodeURIComponent(gameId)}`;
  const branch = `${game}/branches/main`;
  const call = async (method: string, url: string, data?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(url, {
      method,
      headers: {
        cookie: `${cookie.name}=${cookie.value}`,
        origin,
        ...(data === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      redirect: 'error',
      signal: AbortSignal.timeout(SAVE_MS),
    });
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok) throw new Error(`${method} ${new URL(url).pathname} answered HTTP ${response.status}`);
    return body;
  };
  const design = async () => (await call('GET', `${branch}/design`)) as { rev: number; doc: unknown };
  return {
    call: (method: string, path: string, data?: unknown) => call(method, `${game}${path}`, data),
    design,
    /** Takes back saves the page could not undo itself, newest first, as one more change each. */
    async takeBack(saves: readonly SavedChange[]) {
      const sessionId = randomUUID();
      const { token } = (await call('POST', `${branch}/lease`, { sessionId })) as { token: number };
      try {
        for (const save of [...saves].reverse()) {
          const { rev } = await design();
          await call(
            'POST',
            `${branch}/transactions`,
            {
              baseRev: rev,
              leaseToken: token,
              kind: 'manual',
              label: `Undo ${save.label ?? 'the editor check'}`.slice(0, 80),
              baseBuildId: save.baseBuildId,
              commands: save.inverseCommands ?? [],
              patches: save.inverse,
              inverse: save.patches,
              sessionId,
            },
            { 'x-ogm-asset-lock-recovery': 'snapshot-v1' },
          );
        }
      } finally {
        await call('DELETE', `${branch}/lease`, { sessionId, token }).catch(() => undefined);
      }
    },
  };
}

/** The saves that reached the server after `from`. */
export const landed = (saves: readonly SavedChange[], from = 0) =>
  saves.slice(from).filter(({ status = 0 }) => status >= 200 && status < 300);

/**
 * Puts the design back as it was before the step, whatever happened in it: with the editor's Undo while that works,
 * else past the editor. `from` counts the saves there were before the step.
 */
export async function restoreDesign(
  run: EditorRun,
  before: { doc: unknown },
  from: number,
): Promise<{ how: 'undo' | 'server' | 'same'; why?: string }> {
  const isBack = async () => same((await run.api.design()).doc, before.doc) || 'the design is still changed';
  await run.page.waitForTimeout(700); /* A value still at rest in a slider saves a moment later. */
  if ((await isBack()) === true) return { how: 'same' };
  /* An open map scene has an Undo of its own, for its drawing. The one for settings is in the bar on top. */
  const undo = run.page.locator('.ctop').getByRole('button', { name: 'Undo', exact: true });
  let why = 'the design was still not the old one after it';
  /* A slow drag can save more than once, and Undo takes back one save at a time. */
  for (let left = landed(run.saves, from).length; left > 0; left -= 1) {
    const known = run.saves.length;
    try {
      await press(undo);
      await until('it saved nothing', SAVE_MS, async () => landed(run.saves, known).length > 0);
    } catch (error) {
      why = plainReason(error);
      break;
    }
    if ((await isBack()) === true) return { how: 'undo' };
  }
  why += `, see ${await run.shot('undo failed').catch(() => 'no screenshot')}`;
  /* The page holds the lease and would save over this: it opens again for the next step. */
  await run.page.goto('about:blank').catch(() => undefined);
  await run.api.takeBack(landed(run.saves, from));
  if ((await isBack()) !== true)
    throw new Error('the design could not be put back; see before.json in the output folder');
  return { how: 'server', why };
}

export function keepBefore(out: string, gameId: string, before: { rev: number; doc: unknown }): void {
  writeFileSync(join(out, 'before.json'), `${JSON.stringify({ gameId, ...before }, null, 2)}\n`, { mode: 0o600 });
}

/** Deletes the check's own map scene. It works without the page. */
export async function dropDraft({ draft, api }: Pick<EditorRun, 'draft' | 'api'>): Promise<void> {
  if (!draft.scene) return;
  await api.call('PATCH', `/editor/scenes/${encodeURIComponent(draft.scene)}`, { deleted: true });
  draft.scene = undefined;
}

/** Opens the editor, on a map scene if asked, and waits until the game answers and nothing is left to save. */
export async function openEditor(run: EditorRun, scene?: string): Promise<void> {
  const { page, origin, gameId, waitMs } = run;
  await page.goto(
    `${origin}/g/${encodeURIComponent(gameId)}?mode=edit&test=1${scene ? `&scene=${encodeURIComponent(scene)}` : ''}`,
    { timeout: 60_000 },
  );
  await until('the editor did not open', waitMs, async () => {
    if (new URL(page.url()).pathname.startsWith('/sign-in')) return 'the test account is signed out';
    const state = await editorState(page);
    if (state?.bridgeState !== 'ready') return `the game is ${state?.bridgeState ?? 'not there'}`;
    if (state.readOnly) return 'the editor is read-only: another session holds this game';
    if (state.saved !== 'saved') return `the editor says ${state.saved}`;
    return (await run.game.ready())?.manifest !== undefined || 'the game sent no manifest';
  });
}

type EditorState = { bridgeState: string; errorCode?: string; saved: string; readOnly: boolean; mode: string };
/** What the app shows to tests, with `?test` in the address. */
export const editorState = (page: Page): Promise<EditorState | undefined> =>
  page
    .evaluate(() => {
      const host = Reflect.get(window, '__ogmHost') as { game?: EditorState } | undefined;
      const state = host?.game;
      return (
        state && {
          errorCode: state.errorCode,
          bridgeState: state.bridgeState,
          saved: state.saved,
          readOnly: state.readOnly,
          mode: state.mode,
        }
      );
    })
    .catch(() => undefined);

export async function press(button: Locator): Promise<void> {
  await button.click({ timeout: PRESS_MS });
}

/** Waits for the save of what was just changed and checks that the server kept it. */
export async function savedChange(run: EditorRun, from: number): Promise<SavedChange> {
  const save = await until('no save left the editor', SAVE_MS, async () => run.saves[from]);
  await until('the save was not answered', SAVE_MS, async () => save.status !== undefined);
  if (landed([save]).length === 0)
    throw new Error(
      save.status ? `the save was refused with HTTP ${save.status}` : 'the save never reached the server',
    );
  return save;
}
