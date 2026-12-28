export type BusName = 'music' | 'sfx' | 'amb' | 'voice';

/** How loud each group of a game's sounds is before the player's own volume. The app previews tracks at it too. */
export const BUS_GAINS = {
  music: 0.45,
  sfx: 0.8,
  amb: 0.6,
  voice: 1,
} as const satisfies Record<BusName, number>;
