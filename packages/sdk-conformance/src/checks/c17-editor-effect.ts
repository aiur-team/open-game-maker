import type { ControlDecl } from '@ogm/contracts/game';
import type { ActionFrame } from '@ogm/contracts/input';

import { differences, getPointer } from '../json.js';
import type { Check, CheckContext, GameText, Session } from '../types.js';
import { effectValues } from './effect-values.js';
import { linkedChange } from './linked-change.js';
import { controlTargets, fail, message, pass, unchecked, withSession } from './util.js';

const RUN_MS = 4_000;
const STEP_MS = 250;
/** How the run ends. */
const WAYS = [
  { x: 0, y: -1 },
  { x: 0, y: 1 },
];
/** Runs without a change, to learn what differs from run to run by itself. */
const PLAIN_RUNS = 3;
/** Fewer pixels than this are an edge that fell the other way. */
const SMALLEST_CHANGE = 20;
/** One run with its boot, generously, also on a software renderer. */
const RUN_LIMIT_MS = 15_000;

/** The state after each step, and the picture at the end. */
type Run = { texts: GameText[]; picture: string };
type Plain = { run: Run; noisyPaths: Set<string>; noisyPixels: number };
/** The check's context, and one page that compares all pictures. */
type Eyes = { ctx: CheckContext; page: Session };
type Target = { control: ControlDecl; pointer: string };

/** The same four seconds for every run: to the right until something is in the way, then the other ways; every button again and again. */
function pressedAt(ctx: CheckContext, step: number): ActionFrame['actions'] {
  const way = WAYS[step - (RUN_MS / STEP_MS - WAYS.length)] ?? { x: 1, y: 0 };
  return Object.fromEntries(
    Object.entries(ctx.game.manifest.inputs.actions).map(([action, kind], index) => {
      if (kind === 'button') return [action, (step + index) % 4 === 1];
      return [action, kind === 'axis' ? way.x || way.y : way];
    }),
  );
}

/** One fresh game, the change if there is one, and the four seconds. */
function play(ctx: CheckContext, scenario: string | undefined, change?: ReturnType<typeof linkedChange>): Promise<Run> {
  return withSession(ctx, { scenario }, async (session) => {
    if (change) await session.applyDesign(change.doc, change.patches);
    const texts: GameText[] = [];
    for (let step = 0; step < RUN_MS / STEP_MS; step += 1) {
      await session.press(pressedAt(ctx, step));
      await session.advanceTime(STEP_MS);
      texts.push(await session.text());
    }
    await session.idle(0);
    return { texts, picture: await session.picture() };
  });
}

/** What the game does by itself, and what of it changes from run to run. */
async function playPlain({ ctx, page }: Eyes, scenario: string | undefined): Promise<Plain> {
  const runs: Run[] = [];
  for (let index = 0; index < PLAIN_RUNS; index += 1) runs.push(await play(ctx, scenario));
  const [run, ...others] = runs as [Run, ...Run[]];
  const noisyPaths = new Set(others.flatMap(({ texts }) => differences(run.texts, texts)));
  let noisyPixels = 0;
  for (const other of others) noisyPixels = Math.max(noisyPixels, await page.changedPixels(run.picture, other.picture));
  return { run, noisyPaths, noisyPixels };
}

/** Whether the state or the picture is another one, beyond what changes by itself. */
async function differs(page: Session, plain: Plain, before: Run, after: Run, { control }: Target, value: unknown) {
  const own = `/${control.path.split('/').at(-1)}`;
  const inState = differences(before.texts, after.texts).some((path) => {
    if (plain.noisyPaths.has(path)) return false;
    /* A game that prints its settings has not done anything with them. */
    return !(path.endsWith(own) && JSON.stringify(getPointer(after.texts, path)) === JSON.stringify(value));
  });
  return (
    inState ||
    (await page.changedPixels(before.picture, after.picture)) > Math.max(SMALLEST_CHANGE, plain.noisyPixels * 2)
  );
}

async function hasEffect({ ctx, page }: Eyes, target: Target, scenario: string | undefined, plain: Plain) {
  const { controls, design } = ctx.game;
  const { control, pointer } = target;
  const original = getPointer(design, pointer) ?? control.default;
  const changeTo = (value: unknown) => linkedChange(controls, control, pointer, design, value);
  let untouched: Run | undefined;
  for (const value of effectValues(control)!) {
    if (JSON.stringify(value) === JSON.stringify(original)) continue;
    const run = await play(ctx, scenario, changeTo(value));
    if (!(await differs(page, plain, plain.run, run, target, value))) continue;
    /* Applying anything may restart a scene. Only what the value itself does counts. */
    untouched ??= await play(ctx, scenario, changeTo(original));
    if (await differs(page, plain, untouched, run, target, value)) return true;
  }
  return false;
}

const startsOf = ({ game }: CheckContext) => [undefined, ...(game.manifest.scenarios ?? [])];
const chosen = ({ game, only }: CheckContext) => game.controls.filter(({ id }) => only === undefined || id === only);

/** Which controls change something. The first start that shows it is enough. */
async function look(eyes: Eyes, controls: ControlDecl[]): Promise<{ seen: string[]; unseen: Set<ControlDecl> }> {
  const { ctx } = eyes;
  const unseen = new Set(controls);
  const seen: string[] = [];
  for (const scenario of startsOf(ctx)) {
    if (unseen.size === 0) break;
    const plain = await playPlain(eyes, scenario);
    for (const control of unseen) {
      for (const pointer of controlTargets(control, ctx.game.design)) {
        const found = await hasEffect(eyes, { control, pointer }, scenario, plain).catch((error: unknown) => {
          throw new Error(`${control.id}: ${message(error)}`);
        });
        if (!found) continue;
        seen.push(control.id);
        unseen.delete(control);
        break;
      }
    }
  }
  return { seen, unseen };
}

/** #3772: a control at its ends changes the state or the picture, in the normal start or a scenario, or says why not. */
export const c17EditorEffect: Check = {
  id: 'C17',
  name: 'editor-effect',
  timeoutMs: (ctx) =>
    RUN_LIMIT_MS *
    startsOf(ctx).length *
    chosen(ctx).reduce(
      (runs, control) =>
        runs + (1 + (effectValues(control)?.length ?? 0)) * controlTargets(control, ctx.game.design).length,
      PLAIN_RUNS,
    ),
  async run(ctx) {
    const excuses = ctx.game.noEffectSeen ?? {};
    const controls = chosen(ctx);
    if (ctx.only !== undefined && controls.length === 0) return fail(`the game has no control ${ctx.only}`);
    if (controls.length === 0) return unchecked('the game declares no controls');
    const problems = Object.entries(excuses)
      .filter(([id]) => ctx.only === undefined || id === ctx.only)
      .flatMap(([id, reason]) => {
        if (!ctx.game.controls.some((control) => control.id === id))
          return [`${id}: excused, but there is no such control`];
        return reason.trim() ? [] : [`${id}: excused without a reason`];
      });
    const skipped = controls.filter((control) => !effectValues(control)).map(({ id }) => id);
    const { seen, unseen } = await withSession(ctx, {}, (page) =>
      look(
        { ctx, page },
        controls.filter((control) => effectValues(control)),
      ),
    );
    for (const id of seen)
      if (Object.hasOwn(excuses, id))
        problems.push(`${id}: it has an effect, so take it out of design/editor-check.json`);
    const excused: string[] = [];
    for (const { id } of unseen) {
      if (excuses[id]?.trim()) excused.push(`${id}: ${excuses[id]}`);
      else if (!Object.hasOwn(excuses, id)) problems.push(`${id}: no effect seen`);
    }
    if (problems.length > 0) return fail(problems.join('; '));
    const notes = [
      `${seen.length} controls change the game`,
      ...(excused.length ? [`excused: ${excused.join('; ')}`] : []),
      ...(skipped.length ? [`not checked, no state or picture shows them: ${skipped.join(', ')}`] : []),
    ].join('; ');
    return seen.length + excused.length > 0 ? pass(notes) : unchecked(notes);
  },
};
