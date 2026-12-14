/**
 * The playtest module (core#2380): what any game's playtest bot shares. Sight (what a player on screen sees, a memory
 * of it and the frontier to explore), human input (thumb stick, uneven taps, hold-to-charge, reaction delay) and the
 * seeded run driver with its on/off comparison report. The bot's policy (when to heal, block, fight) stays in the game.
 */
export {
  cellKey,
  createSight,
  fieldOfView,
  type Cell,
  type FieldOfViewOptions,
  type Sight,
  type SightOptions,
  type SightView,
  type Tiles,
} from './sight.js';
export {
  createChargeHold,
  createReactionQueue,
  createTapper,
  createThumbStick,
  type ChargeHold,
  type ChargeHoldOptions,
  type Random,
  type Range,
  type ReactionQueue,
  type ReactionQueueOptions,
  type Stick,
  type Tapper,
  type TapperOptions,
  type TelegraphId,
  type ThumbStick,
  type ThumbStickOptions,
} from './human.js';
export {
  compareRuns,
  formatComparison,
  playRun,
  summarizeRuns,
  type PlaytestRunOptions,
  type PlaytestSnapshot,
  type PlaytestSubject,
  type RunComparison,
  type RunReport,
  type RunSummary,
} from './run.js';
