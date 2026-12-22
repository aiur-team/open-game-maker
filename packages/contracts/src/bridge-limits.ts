import { LIMITS_V2 } from './room.js';

/**
 * What a game and the app send each other anyway, and a second of play from everyone else in a full room. Dropped match
 * messages make the games ask for repairs, and the app closes a game whose repairs then breach this limit too.
 */
export const BRIDGE_MAX_MSGS_PER_S =
  120 +
  (LIMITS_V2.maxPlayersCeiling - 1) *
    (LIMITS_V2.inputsPerSec +
      LIMITS_V2.statePerSec +
      LIMITS_V2.checksumPerSec +
      LIMITS_V2.timingPerSec +
      LIMITS_V2.eventPerSec);
