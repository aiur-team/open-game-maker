import { create } from 'zustand';

/** Set while a track from a list plays over the game in the editor. The game's own music is silent then. */
export const useCarriedMusic = create(() => false);
