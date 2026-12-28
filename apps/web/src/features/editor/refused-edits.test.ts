import { afterEach, expect, it, vi } from 'vitest';

import type { DesignDoc, EditorCommand } from '@ogm/contracts/browser';
import { apply } from '@ogm/design-log/browser';

import { dismissToast, notifyState } from '../../lib/notify/slice';
import type { DesignRefused } from './frame-designs';
import { createEditorSession } from './session';
import { buildId, doc, entityId, intent } from './session-test-fixtures';
import { createIntent, deleteEntityIntent } from './transactions';

const FULL = 'The cellar is too small for that';
const NOT_APPLIED = 'Could not apply this change. Please try again.';
const speedIn = (design: DesignDoc) => design.entities[entityId]?.props['enemy.speed'];
const tooFast = (design: DesignDoc) => (Number(speedIn(design)) > 5 ? FULL : undefined);

afterEach(() => {
  for (const toast of notifyState().toasts) dismissToast(toast.id);
});

/**
 * A session with a server that keeps what is saved, and a game that stays on its last design when it refuses one. The
 * server refuses an edit when `save` is false; when it is 'unheard', it saves and its answer gets lost.
 */
function open(refuses: (design: DesignDoc) => string | undefined, save: () => boolean | 'unheard' = () => true) {
  const posts: string[] = [];
  const waiting: (() => void)[] = [];
  const game = { shows: doc(), refuses };
  let saved = doc();
  let rev = 4;
  const session = createEditorSession({
    sessionId: 'session-a',
    leaseToken: 8,
    snapshot: { rev, buildId, doc: saved },
    retryDelayMs: 0,
    api: {
      getSnapshot: async () => ({ rev, buildId, doc: saved }),
      postTransaction: async (body) => {
        posts.push(body.label);
        if (body.baseRev !== rev) return { ok: false, kind: 'conflict', headRev: rev };
        const saves = save();
        if (!saves) return { ok: false, kind: 'failure', status: 422, message: 'Not saved' };
        const inverseCommands = body.commands.map(
          (command) => ({ ...command, value: speedIn(saved) }) as typeof command,
        );
        saved = apply(saved, body.patches);
        rev += 1;
        if (saves === 'unheard') return { ok: false, kind: 'retryable', message: 'Offline' };
        return { ok: true, rev, inverseCommands };
      },
    },
    applyDesign: (design, _patches, _rev, refused?: DesignRefused) => {
      waiting.push(() => {
        const reason = game.refuses(design);
        if (reason) refused?.(reason, game.shows);
        else game.shows = design;
      });
    },
  });
  /* The game answers every design it was sent, and those the answers lead to. */
  const answer = async () => {
    for (let quiet = 0; quiet < 3; quiet += 1) {
      while (waiting.length > 0) {
        quiet = 0;
        waiting.shift()!();
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  const setSpeed = (value: number) => session.getState().submit(intent(session.getState().doc, value));
  const dark: EditorCommand = { op: 'set', control: 'world.dark', targets: 'global', value: true };
  const darken = () => session.getState().submit(createIntent(session.getState().doc, [dark], 'Darken'));
  return { session, game, posts, answer, setSpeed, darken, saved: () => saved, savedSpeed: () => speedIn(saved) };
}
const toasts = () => notifyState().toasts.map(({ text }) => text);

it('takes a refused edit out of the saved design and out of Undo, says why, and goes on working', async () => {
  const editor = open(tooFast);
  await editor.setSpeed(2);
  await editor.answer();
  await editor.setSpeed(9);
  await editor.answer();

  expect(editor.savedSpeed()).toBe(2);
  expect(speedIn(editor.session.getState().doc)).toBe(2);
  expect(editor.session.getState()).toMatchObject({ saved: 'saved', canUndo: true, canRedo: false, error: FULL });
  expect(toasts()).toEqual([FULL]);

  await editor.setSpeed(3);
  await editor.answer();
  expect([editor.savedSpeed(), speedIn(editor.game.shows)]).toEqual([3, 3]);
  expect(editor.session.getState().error).toBeUndefined();
  await editor.session.getState().undo();
  expect(editor.savedSpeed()).toBe(2);
});

it('takes a refused redo back too', async () => {
  const editor = open(() => undefined);
  await editor.setSpeed(9);
  await editor.session.getState().undo();
  await editor.answer();
  editor.game.refuses = tooFast;
  await editor.session.getState().redo();
  await editor.answer();
  expect(editor.savedSpeed()).toBe(1);
  expect(editor.session.getState()).toMatchObject({ canUndo: false, canRedo: false, error: FULL });
});

it('takes back an edit made on top of a refused one before the game had answered', async () => {
  const editor = open(tooFast);
  await editor.setSpeed(9);
  await editor.darken();
  await editor.answer();
  expect(editor.posts).toEqual(['Change speed', 'Darken', 'Undo Darken', 'Undo Change speed']);
  expect(editor.savedSpeed()).toBe(1);
  expect(toasts()).toEqual([FULL]);
});

it('leaves the steps before alone when the game is only busy and refuses everything', async () => {
  const editor = open(() => undefined);
  await editor.setSpeed(2);
  await editor.answer();
  editor.game.refuses = () => 'Busy saving';
  await editor.setSpeed(3);
  await editor.answer();
  expect(editor.posts).toEqual(['Change speed', 'Change speed', 'Undo Change speed']);
  expect(editor.savedSpeed()).toBe(2);
  expect(editor.session.getState().canUndo).toBe(true);
});

it('keeps an edit the game already runs when it refuses only the saved copy of it', async () => {
  let answers = 0;
  const editor = open(() => ((answers += 1) > 1 ? 'Busy saving' : undefined));
  await editor.setSpeed(3);
  await editor.answer();
  expect(editor.posts).toEqual(['Change speed']);
  expect(editor.savedSpeed()).toBe(3);
  expect(toasts()).toEqual([]);
});

it('drops a refused edit that the server refuses too, so the next one works', async () => {
  const save = vi.fn(() => true).mockReturnValueOnce(false);
  const editor = open(tooFast, save);
  await editor.setSpeed(9);
  await editor.answer();
  expect(speedIn(editor.session.getState().doc)).toBe(1);
  expect(editor.session.getState()).toMatchObject({ saved: 'saved', error: NOT_APPLIED });
  await editor.setSpeed(3);
  await editor.answer();
  expect(editor.posts).toEqual(['Change speed', 'Change speed']);
  expect([editor.savedSpeed(), speedIn(editor.game.shows)]).toEqual([3, 3]);
});

it.each([
  ['neither', [false, false]],
  ['only the second', [false, true]],
])('does not make an edit on one that the server refused, when %s could be saved', async (_which, answers) => {
  const editor = open(tooFast, () => answers.shift() ?? true);
  await editor.setSpeed(9);
  await editor.darken();
  await editor.answer();
  expect(editor.session.getState().doc).toEqual(editor.saved());
  expect(new Set(toasts())).toEqual(new Set([NOT_APPLIED]));

  await editor.darken();
  await editor.answer();
  expect(editor.posts.at(-1)).toBe('Darken');
  expect(editor.game.shows).toEqual({ ...doc(), globals: { 'world.dark': true } });
});

it('brings back a thing the game needs when its removal could not be saved either', async () => {
  const editor = open(
    (design) => (design.entities[entityId] ? undefined : 'The cellar needs its skeleton'),
    () => false,
  );
  const { doc: design, submit } = editor.session.getState();
  await submit(deleteEntityIntent(design, entityId, 'Removed skeleton'));
  await editor.darken();
  await editor.answer();
  expect(editor.session.getState().doc).toEqual(doc());
});

it('keeps the design as saved when taking an edit back fails, and tries again with the next one', async () => {
  /* The game refuses each design twice, the second time once it is saved, so it is taken back twice too. */
  const answers = [true, true, false, false];
  const editor = open(tooFast, () => answers.shift() ?? true);
  await editor.setSpeed(9);
  await editor.darken();
  await editor.answer();
  expect(editor.savedSpeed()).toBe(9);
  expect(editor.session.getState()).toMatchObject({ doc: editor.saved(), error: NOT_APPLIED, canUndo: true });
  expect(new Set(toasts())).toEqual(new Set([FULL, NOT_APPLIED]));

  await editor.setSpeed(8);
  await editor.answer();
  expect(editor.saved()).toEqual(doc());
  expect(editor.session.getState()).toMatchObject({ doc: doc(), saved: 'saved', error: FULL, canUndo: false });
});

it('shows what the server has when its answer to taking an edit back gets lost', async () => {
  const answers: (boolean | 'unheard')[] = [true, true, 'unheard'];
  const editor = open(tooFast, () => answers.shift() ?? true);
  await editor.setSpeed(9);
  await editor.darken();
  await editor.answer();
  expect(editor.savedSpeed()).toBe(9);
  expect(editor.session.getState()).toMatchObject({ doc: editor.saved(), saved: 'saved', canUndo: false });
});

/** The creator places something in the arena, which Undo and Redo have in line with the changes to the design. */
const place = ({ session }: ReturnType<typeof open>, thing: string) =>
  session.getState().record!({ before: `without ${thing}`, after: thing, apply: () => true });

it('takes out the refused edit itself when something was placed in the arena after it was sent', async () => {
  const editor = open(tooFast);
  await editor.setSpeed(2);
  await editor.answer();
  await editor.setSpeed(9);
  await place(editor, 'a goblin');
  await editor.answer();
  expect(editor.savedSpeed()).toBe(2);
  expect(editor.session.getState()).toMatchObject({ canUndo: true, canRedo: false, error: FULL });

  /* First the goblin, which is no change to the design, then the edit before the refused one. */
  const { undo } = editor.session.getState();
  await undo();
  expect(editor.posts).toEqual(['Change speed', 'Change speed', 'Undo Change speed']);
  await undo();
  expect(editor.posts.at(-1)).toBe('Undo Change speed');
  expect(editor.savedSpeed()).toBe(1);
  expect(editor.session.getState()).toMatchObject({ canUndo: false, canRedo: true });
});

it('keeps an arena step in Redo when it takes a refused edit out', async () => {
  const editor = open(tooFast);
  await editor.setSpeed(9);
  await place(editor, 'a goblin');
  await editor.session.getState().undo();
  await editor.answer();
  expect(editor.savedSpeed()).toBe(1);
  expect(editor.session.getState()).toMatchObject({ canUndo: false, canRedo: true });
  await editor.session.getState().redo();
  expect(editor.posts).toEqual(['Change speed', 'Undo Change speed']);
  expect(editor.session.getState()).toMatchObject({ canUndo: true, canRedo: false });
});
