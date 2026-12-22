import { create } from 'zustand';

import type { PlaceCard } from './cards';

/** In page pixels, as pointer events give it. */
export type PagePoint = { x: number; y: number };

type Placing = {
  /** The card under a finger that has not lifted it yet, so what it holds loads already. */
  near?: PlaceCard;
  /** The picked card. The canvas has the last word on whether it still is (`usePlaceTarget`). */
  card?: PlaceCard;
  /** Where the middle of the held thing is while its card is dragged. */
  held?: PagePoint;
  /** The point the card would land on. */
  aim?: PagePoint;
  /** What the game said about the last point it was asked about. */
  spot?: PagePoint & { refused: boolean };
  /** The card is on its way into the game. */
  landing?: boolean;
};

/** The card in the creator's hand. The panel it comes from and the canvas it goes to are two places of one editor. */
export const usePlacing = create<Placing>()(() => ({}));
