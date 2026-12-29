import type { launch } from '@ogm/gm-verify';

import type { SetCommand } from './qa-editor-plan.js';
import { heldBy, holds, same } from './qa-editor-plan.js';

type Browser = Awaited<ReturnType<typeof launch>>;
export type Page = Awaited<ReturnType<Browser['newPage']>>;
export type Locator = ReturnType<Page['locator']>;
type Frame = ReturnType<Page['mainFrame']>;

/** A message as the game's own page received or sent it. */
export type GameMessage = { way: 'in' | 'out'; id?: string; replyTo?: string; t: string; payload: unknown };

/**
 * Runs in every page before its scripts and keeps the editor's messages, on the game's side of the bridge. What the
 * editor meant to send does not count: only what arrived in the game, and what the game itself answered.
 */
export function recordGameMessages(): void {
  const kept = /^(ready|error|mode[.:]|design\.|editor\.(arena|scene|action|test|time|screen)|scene\.|scenes\.)/u;
  const log: unknown[] = [];
  let screen: object | undefined;
  Reflect.set(window, '__gmEditorCheck', log);
  Reflect.set(window, '__gmEditorRun', Math.random().toString(36).slice(2));
  const keep = (way: string, data: unknown) => {
    try {
      const message = (typeof data === 'string' ? JSON.parse(data) : data) as Record<string, unknown> | null;
      if (typeof message?.t !== 'string' || !kept.test(message.t)) return;
      const entry = {
        way,
        id: message.id,
        replyTo: message.replyTo,
        t: message.t,
        payload: structuredClone(message.payload),
      };
      /* Where things stand on the screen comes many times a second, and only the last one counts. */
      if (message.t === 'editor.screen' && screen) Object.assign(screen, entry);
      else log.push(entry);
      if (message.t === 'editor.screen') screen ??= entry;
    } catch {
      /* Binary saves and other channels are not the editor's. */
    }
  };
  const received = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage');
  if (received?.set)
    Object.defineProperty(MessagePort.prototype, 'onmessage', {
      ...received,
      set(this: MessagePort, handler: unknown) {
        received.set!.call(
          this,
          typeof handler !== 'function'
            ? handler
            : function (this: MessagePort, event: MessageEvent) {
                keep('in', event.data);
                return (handler as (event: MessageEvent) => unknown).call(this, event);
              },
        );
      },
    });
  const send = Reflect.get(MessagePort.prototype, 'postMessage') as (...args: unknown[]) => void;
  Reflect.set(MessagePort.prototype, 'postMessage', function (this: MessagePort, ...args: unknown[]) {
    keep('out', args[0]);
    return send.apply(this, args);
  });
}

function gameFrame(page: Page, gameId: string): Frame | undefined {
  const path = new RegExp(`^/(?:frame-bootstrap|g|d)/${gameId}/[^/]+/`, 'u');
  return page.frames().find((frame) => frame !== page.mainFrame() && path.test(pathOf(frame.url())));
}
const pathOf = (url: string) => (URL.canParse(url) ? new URL(url).pathname : '');

type Ready = { manifest?: unknown; sceneFields?: boolean; editor?: string[] };

/** The running game, asked in its own page. */
export function gameSide(page: Page, gameId: string) {
  const messages = async (): Promise<GameMessage[]> =>
    ((await gameFrame(page, gameId)
      ?.evaluate(() => Reflect.get(window, '__gmEditorCheck') as unknown)
      .catch(() => undefined)) as GameMessage[]) ?? [];
  return {
    messages,
    /** Another one after a reload: the game started over. */
    run: () =>
      gameFrame(page, gameId)
        ?.evaluate(() => Reflect.get(window, '__gmEditorRun') as string)
        .catch(() => undefined),
    /** What the game says about where it stands, if it says anything. */
    text: () =>
      gameFrame(page, gameId)
        ?.evaluate(() => (Reflect.get(window, 'render_game_to_text') as (() => string) | undefined)?.())
        .catch(() => undefined),
    /** What the game said about itself when it started. */
    ready: async () => find(await messages(), 'ready')?.payload as Ready | undefined,
  };
}

/** The latest message that fits. */
function last(log: readonly GameMessage[], fits: (message: GameMessage) => boolean): GameMessage | undefined {
  for (let index = log.length - 1; index >= 0; index -= 1) if (fits(log[index]!)) return log[index];
  return undefined;
}
const find = (log: readonly GameMessage[], t: string) => last(log, (message) => message.t === t);
const answered = (log: readonly GameMessage[], { id }: GameMessage, t: string) =>
  log.some((message) => message.way === 'out' && message.t === t && message.replyTo === id);
const refusal = (log: readonly GameMessage[], { id }: GameMessage) =>
  (log.find((message) => message.t === 'error' && message.replyTo === id)?.payload as { message?: string } | undefined)
    ?.message;

/** The last design the game said it took. `undefined`: it still plays the one it started with. */
export function gameDesign(log: readonly GameMessage[]): unknown {
  const taken = last(
    log,
    (message) => message.way === 'in' && message.t === 'design.apply' && answered(log, message, 'design.applied'),
  );
  return (taken?.payload as { doc?: unknown } | undefined)?.doc;
}

/** The mode the game is in, as it was last told. */
export function gameMode(log: readonly GameMessage[]): 'play' | 'edit' | undefined {
  const told = last(log, ({ way, t }) => way === 'in' && (t === 'mode.set' || /^mode:/u.test(t)));
  if (!told) return undefined;
  if (told.t === 'mode.set') return (told.payload as { mode: 'play' | 'edit' }).mode;
  return answered(log, told, 'mode.changed') ? (told.t.slice('mode:'.length) as 'play' | 'edit') : undefined;
}

/** Why the running game does not have a change, or nothing when it does. */
export function missingChange(log: readonly GameMessage[], command: SetCommand): string | undefined {
  const doc = gameDesign(log);
  if (doc !== undefined && holds(doc, command)) return undefined;
  const sent = last(log, ({ way, t }) => way === 'in' && t === 'design.apply');
  if (!sent) return 'the running game never received a design';
  const why = refusal(log, sent);
  if (why) return `the game refused the change: ${why.slice(0, 160)}`;
  if (!answered(log, sent, 'design.applied')) return 'the game received a design and never said that it took it';
  return `the game has ${JSON.stringify(heldBy(doc, command)).slice(0, 80)}, not ${JSON.stringify(command.value)?.slice(0, 80)}`;
}

/** Why the game is not back at the design it had, for the control that was changed. */
export function notRestored(log: readonly GameMessage[], command: SetCommand, before: unknown, fallback: unknown) {
  const doc = gameDesign(log);
  const old = heldBy(before, command).map((value) => value ?? fallback);
  const now = heldBy(doc, command).map((value) => value ?? fallback);
  return doc === undefined || same(old, now) ? undefined : `the game still has ${JSON.stringify(now).slice(0, 80)}`;
}

type Arena = {
  phase: string;
  layout: { enemy: string; position?: number[]; data?: Record<string, unknown> }[];
  test?: Record<string, unknown>;
};

/** How fast the game was last told to run. */
export const editorTime = (log: readonly GameMessage[], from = 0) =>
  last(log.slice(from), ({ way, t }) => way === 'in' && t === 'editor.time')?.payload as
    { rate: number; step?: number } | undefined;

/** The fight the game was last asked to play or lay out, unless it refused. */
export function gameArena(log: readonly GameMessage[], from = 0): { arena?: Arena; refused?: string } {
  const recent = log.slice(from);
  const told = last(recent, ({ way, t }) => way === 'in' && t === 'editor.arena');
  if (!told) return {};
  const refused = refusal(recent, told);
  return refused === undefined ? { arena: told.payload as Arena } : { refused: refused.slice(0, 160) };
}

/** The scene the game was last asked to open, or only to try, with its answer and why it refused. */
export function gameScene(log: readonly GameMessage[], from = 0, trying = false) {
  const recent = log.slice(from > log.length ? 0 : from);
  const told = last(
    recent,
    ({ way, t, payload }) =>
      way === 'in' && t === 'editor.scene.load' && (!trying || (payload as { try?: boolean }).try === true),
  );
  if (!told) return undefined;
  const answer = recent.find(({ way, replyTo }) => way === 'out' && replyTo === told.id)?.payload as
    { ok?: boolean; reason?: string; refused?: string } | undefined;
  /* A game that can read a scene and will not play it answers `ok` with what it refused. */
  const refused = answer?.refused ?? (answer?.ok === false ? (answer.reason ?? 'it gave no reason') : undefined);
  return { opening: told.payload as Record<string, unknown>, refused: refused?.slice(0, 160) };
}
