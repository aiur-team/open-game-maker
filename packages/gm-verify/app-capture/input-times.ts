/** How long `gm qa inputs` waits for a game to load and to start. */
export const LOAD_MS = 180_000;
/** A title may still move in after the first frame. */
export const TITLE_MS = 3_000;
export const IDLE_MS = 2_500;
export const STAY_MS = 1_000;
/**
 * How long a title is watched without a press, and how long a start may take: a title that turns into something else by
 * itself, such as a demo, would otherwise pass for a game that somebody started.
 */
export const STARTED_MS = 15_000;
/** A start that loads a level may take longer; then the title is opened again and has to stay for as long. */
export const SLOW_START_MS = 60_000;
