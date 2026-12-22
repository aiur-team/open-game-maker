import { create } from 'zustand';

import type { PagePoint } from '../canvas-view';
import type { Drag } from '../tools/press';
import type { PlaceCard } from './cards';

/** What a canvas says about a point. */
export type Spot = {
  /** Puts the card there, where it can be. The answer selects the new thing; without one it was refused after all. */
  place?(): Promise<(() => void) | undefined>;
  /** The corners on the page of the cell it would be in. */
  cell?: readonly PagePoint[];
};

/** Where cards go: the arena or the level in the running game, or the open map scene. */
export type CardCanvas = {
  /** Cards can be picked and placed now. */
  ready: boolean;
  /** What it could not do last. */
  error?: string;
  /** What is on it. Once that is another object, what it said about a spot may not hold any more. */
  contents: unknown;
  look(card: PlaceCard, point: PagePoint): Promise<Spot>;
  /** Paints with the card from a point on, when the creator has the brush on for it. */
  brush?(card: PlaceCard): ((from: PagePoint) => Drag) | undefined;
};

type Placing = {
  /** The card under a finger that has not lifted it yet, so what it holds loads already. */
  near?: PlaceCard;
  /** The picked card. The canvas has the last word on whether it still is (`usePlaceTarget`). */
  card?: PlaceCard;
  /** Where the middle of the held thing is while its card is dragged. */
  held?: PagePoint;
  /** The point the card would land on. */
  aim?: PagePoint;
  /** What the canvas said about the last point it was asked about, and what was on it then. */
  spot?: PagePoint & Spot & Pick<CardCanvas, 'contents'>;
  /** The card is on its way onto the canvas. */
  landing?: boolean;
  /** The canvas took nothing from the last press. */
  missed?: boolean;
  /** Cards paint, where their chip has the brush. It stays on from one card to the next. */
  brush?: boolean;
};

/** The card in the creator's hand. The panel it comes from and the canvas it goes to are two places of one editor. */
export const usePlacing = create<Placing>()(() => ({}));

export const emptyHand = () => usePlacing.setState(({ brush, missed }) => ({ brush, missed }), true);

/** Aims the card in hand at a point, or at none. */
export const aimAt = (aim?: PagePoint) => usePlacing.setState(aim ? { aim } : { aim, spot: undefined });
