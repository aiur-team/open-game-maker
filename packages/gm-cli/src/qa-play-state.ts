import type { StateInputChange } from '@ogm/gm-verify';

import { INPUT_OVER_IDLE, MIN_SMALL_INPUT_CHANGE } from './qa-play-check.js';

export { stateInputChange, type StateInputChange, type StateSample } from '@ogm/gm-verify';

/**
 * The input moved the game by its own state: it changed a field no idle sample changed, the idle samples covered at
 * least `INPUT_OVER_IDLE` times the input's ticks (time for the game's own periodic changes, such as a piece landing,
 * to show), and the frame visibly changed. Short idle cover proves nothing, so it does not pass.
 */
export function stateMoved(change: StateInputChange | null | undefined, inputChange: number): boolean {
  return (
    !!change &&
    change.novel.length > 0 &&
    change.inputTicks > 0 &&
    change.idleTicks >= INPUT_OVER_IDLE * change.inputTicks &&
    inputChange >= MIN_SMALL_INPUT_CHANGE
  );
}
