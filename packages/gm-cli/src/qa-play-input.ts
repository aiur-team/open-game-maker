import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { tapGameStep } from '@ogm/gm-verify';

import { frameStddev, moveKey, type PlayInput, type PlayManifest, type PlayObservation } from './qa-play-check.js';
import { ownControls } from './qa-play-controls.js';
import { burst, measureInput, settledBaseline } from './qa-play-motion.js';
import { stateInputChange, type StateSample } from './qa-play-state.js';

type Page = Parameters<typeof tapGameStep>[0];
type Locator = ReturnType<Page['locator']>;
type Box = { x: number; y: number; width: number; height: number };

/* Idle state sampling before the frame baseline: long enough for the game's own periodic changes, a piece landing. */
const IDLE_STATE_MS = 6_000;

type Play = {
  page: Page;
  frame: Box;
  /** Where the stills go. */
  out: string;
  observation: PlayObservation;
  manifest: PlayManifest;
  releaseCheck: boolean;
  moveStick: Locator;
  shot(): Promise<Buffer>;
  left(cap: number): number;
  progress(line: string): void;
  visibleControlBox(control: Locator): Promise<Box | null>;
};

/** Makes one input in the running game, the host's stick where there is one, and measures what it changed. */
export async function tryPlayInput(play: Play, stick: Box | null): Promise<void> {
  const { page, frame, out, observation, manifest, releaseCheck, moveStick } = play;
  const { shot, left, progress, visibleControlBox } = play;
  const exclude = await ownControls(page, frame);
  /* The game's own state, the shell's newest replay keyframe: what a key changed that idling never does (#2143). */
  const gameState = () =>
    page
      .evaluate(async () => {
        const host = window as unknown as {
          __ogmHost?: { game?: { captureReplay?: () => Promise<{ keyframes?: StateSample[] } | undefined> } };
        };
        const frame = (await host.__ogmHost?.game?.captureReplay?.())?.keyframes?.at(-1);
        return frame && typeof frame.tick === 'number' ? { tick: frame.tick, state: frame.state } : null;
      })
      .catch(() => null);
  const idleStates: StateSample[] = [];
  const keepState = async () => {
    const sample = await gameState();
    if (sample) idleStates.push(sample);
  };
  for (const end = Date.now() + IDLE_STATE_MS; Date.now() < end; await page.waitForTimeout(500)) await keepState();
  const baseline = await settledBaseline(shot, (ms) => page.waitForTimeout(ms), exclude);
  const { before, idleChange, idlePeak, idleTravel } = baseline;
  writeFileSync(join(out, 'ingame.png'), before);
  observation.frameStddev = await frameStddev(before);
  Object.assign(observation, { idleChange, idlePeak, idleTravel, unsettled: !baseline.settled });
  observation.restless = !baseline.still;
  const right = page.locator('[data-stick="move"][data-dpad] [data-direction="right"]').first();
  const dpad = stick ? await visibleControlBox(right) : null;
  const key = moveKey(manifest);
  const tapButton = page.locator('button[data-action]:visible:not([aria-disabled="true"])').first();
  const hostTap = releaseCheck && !stick && !key && (await tapButton.isVisible());
  const input: PlayInput = stick ? 'stick' : key ? 'key' : hostTap ? 'tap' : 'swipe';
  [observation.mouseSwipe, observation.syntheticTouch] = [input === 'swipe', input === 'stick'];
  const touchTarget = dpad ? right : stick ? moveStick : null;
  await keepState();
  if (input === 'key') await page.keyboard.down(key!);
  else if (input === 'tap') await tapButton.tap({ timeout: left(10_000) });
  else {
    const from = dpad
      ? { x: dpad.x + dpad.width / 2, y: dpad.y + dpad.height / 2 }
      : stick
        ? { x: stick.x + stick.width / 2, y: stick.y + stick.height / 2 }
        : { x: frame.x + frame.width / 2 - 40, y: frame.y + frame.height / 2 };
    if (touchTarget)
      await touchTarget.dispatchEvent('pointerdown', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: from.x,
        clientY: from.y,
      });
    else {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
    }
    for (let step = 1; !dpad && step <= 8; step += 1) {
      if (touchTarget)
        await touchTarget.dispatchEvent('pointermove', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: from.x + step * 10,
          clientY: from.y,
        });
      else await page.mouse.move(from.x + step * 10, from.y);
      await page.waitForTimeout(16);
    }
  }
  // Hold the input as long as the idle wait lasted; then a burst, still holding, shows a small hero walk (#4382).
  await page.waitForTimeout(input === 'key' ? 800 : 670);
  const walk = [await shot(), ...(await burst(shot, (ms) => page.waitForTimeout(ms), 9))];
  const moved = walk[0]!;
  const afterState = await gameState();
  if (input === 'key') await page.keyboard.up(key!);
  else if (touchTarget) await touchTarget.dispatchEvent('pointerup', { pointerId: 1, pointerType: 'touch' });
  else if (input === 'swipe') await page.mouse.up();
  writeFileSync(join(out, 'input.png'), moved);
  observation.input = input;
  observation.steps!.push(
    input === 'key' ? `hold ${key} 800 ms` : input === 'tap' ? 'tap gameplay' : `${dpad ? 'd-pad' : input} right`,
  );
  const { inputChange, inputTravel } = Object.assign(observation, await measureInput(baseline, walk, exclude));
  observation.stateChange = afterState ? stateInputChange(idleStates, afterState) : null;
  progress(
    `${input}: idle ${idleChange.toFixed(3)} (peak ${idlePeak.toFixed(3)}, travel ${idleTravel.toFixed(1)}${baseline.still ? '' : ', never still'}), input ${inputChange.toFixed(3)} (travel ${inputTravel.toFixed(1)}), state ${JSON.stringify(observation.stateChange ?? null)}`,
  );
}
